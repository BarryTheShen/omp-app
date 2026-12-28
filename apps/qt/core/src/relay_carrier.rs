//! Carries this computer's browser relay to an omp-app server as a paired device.
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::io::Write;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::http::header::{HeaderName, HeaderValue};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::Message;

pub const SOCKET_PROTOCOL: &str = "omp-app";
pub const SOCKET_DEVICE_PROTOCOL_PREFIX: &str = "omp-app.device.";
const PAIR_PATH: &str = "/pair/code";
const RELAY_PATH: &str = "/browser-relay";
const LEGACY_ADDR: &str = "127.0.0.1:9224";
const LOOK: Duration = Duration::from_secs(2);
const FETCH_TIMEOUT: Duration = Duration::from_secs(10);
const RETRY: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct DeviceKey { device_id: String, key: String }
type Keys = HashMap<String, DeviceKey>;

#[derive(Debug, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
enum PairAnswer { Wrong { #[serde(rename = "triesLeft")] tries_left: u32 }, Expired, Paired { #[serde(rename = "deviceId")] device_id: String, key: Option<String> } }

pub struct RelayCarrier {
    stop: watch::Sender<bool>,
    tasks: Vec<JoinHandle<()>>,
    status: watch::Receiver<String>,
    status_tx: watch::Sender<String>,
}
impl RelayCarrier {
    pub fn stop(&self) {
        let _ = self.status_tx.send("stopped".into());
        let _ = self.stop.send(true);
        for task in &self.tasks { task.abort(); }
    }
    pub fn status(&self) -> String { self.status.borrow().clone() }
}
impl Drop for RelayCarrier { fn drop(&mut self) { self.stop(); } }

pub fn code_shaped(code: &str) -> bool {
    code.len() <= 20 && code.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn keys_file() -> Option<PathBuf> {
    let state = std::env::var_os("XDG_STATE_HOME").map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/state")))?;
    Some(state.join("omp-desktop/relay-keys.json"))
}
fn read_keys(path: &Path) -> Keys {
    fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}
fn write_keys(path: &Path, keys: &Keys) -> Result<(), String> {
    let parent = path.parent().ok_or("the relay key file has no parent folder")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut options = fs::OpenOptions::new();
    options.create(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    }
    file.set_len(0).map_err(|e| e.to_string())?;
    file.write_all(&serde_json::to_vec_pretty(keys).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn endpoint_discovery_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".omp/browser-relay/endpoints"))
}

/// Parse valid `pid-port` endpoint records and sort newest first by modification time.
pub fn parse_endpoints(dir: &Path) -> Vec<(PathBuf, u16, std::time::SystemTime)> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some((pid, port)) = name.split_once('-') else { continue };
        if pid.parse::<u32>().ok().filter(|p| *p > 0).is_none() { continue; }
        let Ok(port) = port.parse::<u16>() else { continue };
        if port == 0 { continue; }
        if let Ok(meta) = entry.metadata() { found.push((entry.path(), port, meta.modified().unwrap_or(std::time::UNIX_EPOCH))); }
    }
    found.sort_by(|a, b| b.2.cmp(&a.2));
    found
}

async fn pair(server: &str, code: &str, name: &str) -> Result<DeviceKey, String> {
    let url = format!("{server}{PAIR_PATH}");
    let response = reqwest::Client::new().post(url).header("origin", server).json(&json!({"code": code.trim(), "name": name, "kind": "browser-relay", "keep": "host"}))
        .timeout(Duration::from_secs(15)).send().await.map_err(|e| format!("the app at {server} did not answer ({e})"))?;
    let status = response.status();
    if !status.is_success() { return Err(format!("the app at {server} refused to pair (HTTP {})", status.as_u16())); }
    let answer: PairAnswer = response.json().await.map_err(|_| format!("the app at {server} answered something else"))?;
    match answer {
        PairAnswer::Wrong { tries_left } => Err(format!("that code is not right ({tries_left} tries left)")),
        PairAnswer::Expired => Err("no code works now: make a new one and run this again".into()),
        PairAnswer::Paired { device_id, key: Some(key) } => Ok(DeviceKey { device_id, key }),
        PairAnswer::Paired { key: None, .. } => Err("the app paired but gave no key".into()),
    }
}

fn relay_url(server: &str) -> String { format!("{}{RELAY_PATH}", server.trim_end_matches('/').replace("https://", "wss://").replace("http://", "ws://")) }
async fn connect(server: &str, key: &str, suffix: &str) -> Result<tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>, String> {
    let mut req = format!("{}{suffix}", relay_url(server)).into_client_request().map_err(|e| e.to_string())?;
    req.headers_mut().insert("origin", HeaderValue::from_str(server).map_err(|e| e.to_string())?);
    let protocols = format!("{SOCKET_PROTOCOL}, {SOCKET_DEVICE_PROTOCOL_PREFIX}{key}");
    req.headers_mut().insert(HeaderName::from_static("sec-websocket-protocol"), HeaderValue::from_str(&protocols).map_err(|e| e.to_string())?);
    tokio_tungstenite::connect_async(req).await.map(|(socket, _)| socket).map_err(|e| e.to_string())
}
fn unpaired(code: CloseCode) -> bool { u16::from(code) == 4401 }

async fn copy_socket<A, B>(mut left: A, mut right: B) -> Option<(u16, String)>
where A: futures_util::Stream<Item=Result<Message, tokio_tungstenite::tungstenite::Error>> + futures_util::Sink<Message> + Unpin,
      B: futures_util::Stream<Item=Result<Message, tokio_tungstenite::tungstenite::Error>> + futures_util::Sink<Message> + Unpin {
    let mut close = None;
    loop { tokio::select! {
        a = left.next() => match a {
            Some(Ok(message)) => {
                if let Message::Close(Some(frame)) = &message { close = Some((u16::from(frame.code), frame.reason.to_string())); }
                if right.send(message).await.is_err() { break }
            },
            _ => break,
        },
        b = right.next() => match b {
            Some(Ok(message)) => {
                if let Message::Close(Some(frame)) = &message { close = Some((u16::from(frame.code), frame.reason.to_string())); }
                if left.send(message).await.is_err() { break }
            },
            _ => break,
        },
    }}
    let _ = left.close().await; let _ = right.close().await;
    close
}

async fn legacy_listener(server: String, key: String, say: watch::Sender<String>, mut stop: watch::Receiver<bool>) {
    let listener = match TcpListener::bind(LEGACY_ADDR).await { Ok(l) => l, Err(_) => { let _ = say.send("Port 9224 on 127.0.0.1 is taken by another program, so a browser extension of omp 19.0 or older cannot connect here; a browser of omp 19.1 or later is linked through omp's own helper all the same.".into()); return; } };
    loop { tokio::select! {
        _ = stop.changed() => break,
        accepted = listener.accept() => if let Ok((stream, _)) = accepted {
            let server = server.clone(); let key = key.clone(); let say = say.clone();
            tokio::spawn(async move {
                let socket = tokio_tungstenite::accept_hdr_async(stream, |request: &Request, response: Response| {
                    let origin = request.headers().get("origin").and_then(|v| v.to_str().ok()).unwrap_or("");
                    if request.uri().path() != "/ext" || origin.is_empty() || !valid_extension_origin(origin) { return Err(tokio_tungstenite::tungstenite::handshake::server::ErrorResponse::new(Some("Forbidden".into()))); }
                    Ok(response)
                }).await;
                let Ok(local) = socket else { return };
                if let Ok(upstream) = connect(&server, &key, "").await {
                    let _ = say.send("The browser's extension is connected to the app.".into());
                    if let Some((code, reason)) = copy_socket(local, upstream).await {
                        if code == 4401 {
                            forget_key(&server);
                            let _ = say.send("This computer's browser relay is no longer paired with the app (removed in Settings → App → Devices). Run it again with a new code.".into());
                        } else if code == 4409 {
                            let _ = say.send(format!("The app turned the extension away: {reason}"));
                        }
                    }
                }
            });
        }
    }}
}
pub fn valid_extension_origin(origin: &str) -> bool {
    let Some(id) = origin.strip_prefix("chrome-extension://") else { return false };
    id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

#[derive(Deserialize)]
struct CarrierRequest { t: String, id: String, path: String, host: String, #[serde(default)] method: String }
fn valid_request(value: &Value) -> Option<CarrierRequest> {
    let request: CarrierRequest = serde_json::from_value(value.clone()).ok()?;
    (matches!(request.t.as_str(), "http" | "open") && request.path.starts_with('/')).then_some(request)
}
fn listener_inodes(port: u16) -> Vec<String> {
    let Ok(tcp) = fs::read_to_string("/proc/net/tcp") else { return Vec::new() };
    tcp.lines().filter_map(|line| {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.get(3).copied() != Some("0A") { return None; }
        let (address, port_hex) = fields.get(1)?.split_once(':')?;
        if address != "0100007F" || u16::from_str_radix(port_hex, 16).ok() != Some(port) { return None; }
        fields.get(9).map(|inode| (*inode).to_owned())
    }).collect()
}

fn owns_listener(pid: u32, inodes: &[String]) -> bool {
    if inodes.is_empty() { return false; }
    let Ok(fds) = fs::read_dir(format!("/proc/{pid}/fd")) else { return false };
    fds.flatten().any(|fd| {
        fs::read_link(fd.path()).ok().is_some_and(|target| {
            let target = target.to_string_lossy();
            inodes.iter().any(|inode| target == format!("socket:[{inode}]"))
        })
    })
}

fn discover_live_endpoint(dir: &Path) -> Option<String> {
    parse_endpoints(dir).into_iter().find_map(|(path, port, _)| {
        let pid = path.file_name()?.to_string_lossy().split('-').next()?.parse::<u32>().ok()?;
        owns_listener(pid, &listener_inodes(port)).then(|| format!("http://127.0.0.1:{port}"))
    })
}

async fn native_link(server: String, key: String, say: watch::Sender<String>, mut stop: watch::Receiver<bool>) {
    let mut retry_at = tokio::time::Instant::now();
    let mut refused = String::new();
    loop {
        if *stop.borrow() { break; }
        let endpoint = endpoint_discovery_dir().and_then(|dir| discover_live_endpoint(&dir));
        if let Some(endpoint) = endpoint {
            if tokio::time::Instant::now() >= retry_at {
                let mut wait_before_retry = true;
                if let Ok(mut control) = connect(&server, &key, "?link=relay").await {
                    refused.clear();
                    let _ = say.send("This computer's browser is linked to the app.".into());
                    let mut channels: Vec<JoinHandle<()>> = Vec::new();
                    let mut endpoint_poll = tokio::time::interval(LOOK);
                    endpoint_poll.tick().await;
                    loop {
                        tokio::select! {
                            _ = stop.changed() => {
                                let _ = control.close(None).await;
                                for channel in channels { channel.abort(); }
                                return;
                            }
                            _ = endpoint_poll.tick() => {
                                let newest = endpoint_discovery_dir().and_then(|dir| discover_live_endpoint(&dir));
                                if newest.as_deref() != Some(endpoint.as_str()) {
                                    wait_before_retry = false;
                                    let _ = control.close(None).await;
                                    break;
                                }
                            }
                            incoming = control.next() => match incoming {
                                Some(Ok(Message::Text(text))) => if let Ok(value) = serde_json::from_str::<Value>(&text) {
                                    if let Some(req) = valid_request(&value) {
                                        if req.t == "http" {
                                            let method = if req.method.is_empty() { reqwest::Method::GET } else { req.method.parse().unwrap_or(reqwest::Method::GET) };
                                            let result = reqwest::Client::new().request(method, format!("{endpoint}{}", req.path)).header("host", &req.host).timeout(FETCH_TIMEOUT).send().await;
                                            let reply = match result {
                                                Ok(resp) => {
                                                    let status = resp.status().as_u16();
                                                    let content_type = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("text/plain").to_owned();
                                                    let body = resp.text().await.unwrap_or_default();
                                                    json!({"t":"http","id":req.id,"status":status,"contentType":content_type,"body":body})
                                                }
                                                Err(error) => json!({"t":"http","id":req.id,"status":502,"contentType":"text/plain","body":format!("The browser's relay did not answer: {error}")}),
                                            };
                                            let _ = control.send(Message::Text(reply.to_string().into())).await;
                                        } else {
                                            let server = server.clone();
                                            let key = key.clone();
                                            let url = format!("{}{}", endpoint.replace("http://", "ws://"), req.path);
                                            let id = req.id.clone();
                                            channels.push(tokio::spawn(async move {
                                                if let Ok((local, _)) = tokio_tungstenite::connect_async(url).await {
                                                    if let Ok(upstream) = connect(&server, &key, &format!("?channel={}", urlencoding(&id))).await {
                                                        let _ = copy_socket(local, upstream).await;
                                                    }
                                                }
                                            }));
                                        }
                                    }
                                },
                                Some(Ok(Message::Close(frame))) => {
                                    if let Some(frame) = frame.as_ref() {
                                        if unpaired(frame.code) {
                                            forget_key(&server);
                                            let _ = say.send("This computer's browser relay is no longer paired with the app (removed in Settings → App → Devices). Run it again with a new code.".into());
                                            for channel in channels { channel.abort(); }
                                            return;
                                        }
                                        if u16::from(frame.code) == 4409 {
                                            let reason = frame.reason.to_string();
                                            if reason != refused {
                                                let _ = say.send(format!("The app turned this computer's browser away: {reason}"));
                                                refused = reason;
                                            }
                                        }
                                    }
                                    if frame.as_ref().is_some_and(|frame| u16::from(frame.code) == 1000) {
                                        wait_before_retry = false;
                                    }
                                    break;
                                }
                                Some(Err(_)) | None => break,
                                _ => {}
                            }
                        }
                    }
                    for channel in channels { channel.abort(); }
                }
                retry_at = if wait_before_retry { tokio::time::Instant::now() + RETRY } else { tokio::time::Instant::now() };
            }
        }
        tokio::select! { _ = stop.changed() => break, _ = tokio::time::sleep(LOOK) => {} }
    }
}
fn urlencoding(s: &str) -> String { s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect() }
fn forget_key(server: &str) { if let Some(file) = keys_file() { let mut keys = read_keys(&file); keys.remove(server); let _ = write_keys(&file, &keys); } }

/// Pair if needed, save the key, then carry both current and legacy browser relay connections.
pub async fn start(server: &str, code: Option<&str>, name: &str) -> Result<RelayCarrier, String> {
    if code.is_some_and(|code| !code_shaped(code.trim())) { return Err("that is not a pairing code".into()); }
    let file = keys_file().ok_or("the app could not find its state folder")?;
    let mut keys = read_keys(&file);
    if !keys.contains_key(server) {
        let entered = code.ok_or("a one-time pairing code is needed")?;
        let paired = pair(server, entered, name).await.map_err(|why| format!("Not paired: {why}."))?;
        keys.insert(server.to_owned(), paired.clone()); write_keys(&file, &keys)?;
    }
    let key = keys.get(server).expect("paired key").key.clone();
    let (stop, receiver) = watch::channel(false);
    let (status_tx, status) = watch::channel("Starting the browser relay…".to_owned());
    let server = server.to_owned(); let legacy_server = server.clone(); let legacy_key = key.clone();
    let legacy_status = status_tx.clone(); let legacy_stop = receiver.clone();
    let old = tokio::spawn(legacy_listener(legacy_server, legacy_key, legacy_status, legacy_stop));
    let native = tokio::spawn(native_link(server, key, status_tx.clone(), receiver.clone()));
    Ok(RelayCarrier { stop, tasks: vec![old, native], status, status_tx })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn pairing_codes_match_the_desktop_format() { assert!(code_shaped("K7F3-QX9M")); for bad in ["", "--bad", "a b", "x".repeat(21).as_str()] { assert!(!code_shaped(bad)); } }
    #[test] fn extension_origin_is_strict() { assert!(valid_extension_origin("chrome-extension://abcdefghijklmnopabcdefghijklmnop")); assert!(!valid_extension_origin("https://abcdefghijklmnopabcdefghijklmnop")); assert!(!valid_extension_origin("chrome-extension://aaaaaaaa")); }
    #[test] fn keys_file_round_trips_and_is_private() {
        let path = std::env::temp_dir().join(format!("omp-relay-keys-{}", std::process::id()));
        let mut keys = Keys::new(); keys.insert("https://server.example".into(), DeviceKey { device_id: "device".into(), key: "secret".into() });
        write_keys(&path, &keys).unwrap(); assert_eq!(read_keys(&path), keys);
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600); }
        let _ = fs::remove_file(path);
    }
    #[test] fn endpoint_records_reject_invalid_names_and_sort_newest() {
        let dir = std::env::temp_dir().join(format!("omp-relay-endpoints-{}", std::process::id())); fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("123-4567"), "").unwrap(); fs::write(dir.join("bad"), "").unwrap(); fs::write(dir.join("0-123"), "").unwrap();
        let found = parse_endpoints(&dir); assert_eq!(found.len(), 1); assert_eq!(found[0].1, 4567);
        let _ = fs::remove_dir_all(dir);
    }
}
