//! Agent access on this computer (#20), as the Tauri window does it (`apps/desktop/src-tauri/src/access.rs`): the
//! app talks to this computer's agent (`omp-app-device run`, a user service) over its control socket,
//! `$XDG_RUNTIME_DIR/omp-app-device/agent.sock`, one JSON request per line and one line back (`ok <json>`, `ok`,
//! `error <reason>`); setting up and removing run `omp-app-device` as root through pkexec; the agent's `watch` stream
//! tells what happens (state, sessions, requests). Turning access on, extending it, sudo, allowing a chat or a folder
//! and acknowledging a review make the agent's guard ask the person's password with the system's own dialog.
//!
//! The Qt window draws its own panel, so there is no page whose origin could differ from the window's server: only the
//! window's server and the agent's record of its link decide (`refused`).

use base64::Engine;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// The program the desktop package installs for agent access (idle until set up).
pub const PROGRAM: &str = "/usr/lib/omp-app-device/omp-app-device";
/// The longest access, extension and sudo one click gives, in minutes (the guard's own caps).
pub const LONGEST_ON: u64 = 480;
pub const LONGEST_SUDO: u64 = 30;

pub fn socket_path() -> PathBuf {
    let runtime = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
    runtime.join("omp-app-device").join("agent.sock")
}

/// One request to the agent and its one-line answer: `ok <json>` (the JSON), `ok` (null), or `error <reason>`.
pub fn ask(request: &Value) -> Result<Value, String> {
    let mut stream = UnixStream::connect(socket_path())
        .map_err(|_| "Agent access is not set up on this computer (its agent is not running).".to_owned())?;
    stream.write_all(format!("{request}\n").as_bytes()).map_err(|error| error.to_string())?;
    // The agent answers within its own limits (5 minutes while a password is asked); never wait past them.
    stream.set_read_timeout(Some(Duration::from_secs(330))).map_err(|error| error.to_string())?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).map_err(|error| error.to_string())?;
    answer_of(line.trim_end())
}

/// The agent's answer line as a result.
fn answer_of(line: &str) -> Result<Value, String> {
    if let Some(body) = line.strip_prefix("ok ") {
        return serde_json::from_str(body).map_err(|error| error.to_string());
    }
    if line == "ok" {
        return Ok(Value::Null);
    }
    Err(line.strip_prefix("error ").unwrap_or("The agent did not answer.").to_owned())
}

/// Why the window may not act on this computer's agent access, or None when it may: a window showing a server, whose
/// agent answers and is linked to a server (any server: a window on any server controls it). `linked` is the agent's
/// record of the link, None when the agent did not answer (never taken as linked to nothing). `allow_unlinked` lets a
/// computer linked to no server be acted on (Remove only).
pub fn refused(origin: Option<&str>, linked: Option<&Value>, allow_unlinked: bool) -> Option<String> {
    if origin.is_none() {
        return Some(NO_SERVER.to_owned());
    }
    let Some(linked) = linked else {
        return Some(
            "This computer's agent does not answer (omp-app-device.service). To remove agent access without it, run sudo omp-app-device remove."
                .to_owned(),
        );
    };
    (linked.is_null() && !allow_unlinked).then(|| "This computer is not linked to any server.".to_owned())
}

/// The refusal for a window that shows no server.
pub const NO_SERVER: &str = "This window shows no server.";

/// One password dialog at a time: a second request while one is open is refused.
pub fn one_dialog(request: &Value) -> Result<Value, String> {
    static OPEN: AtomicBool = AtomicBool::new(false);
    if OPEN.swap(true, Ordering::SeqCst) {
        return Err("A password dialog is already open.".to_owned());
    }
    let answer = ask(request);
    OPEN.store(false, Ordering::SeqCst);
    answer
}

/// The agent request for one of the panel's actions (`op` as the agent names it, `args` from the panel), with this
/// process's id where the guard needs it and lengths capped; whether its answer may need the person's password. None
/// for an action the panel does not have.
pub fn request_for(op: &str, args: &Value, pid: u32) -> Option<(Value, bool)> {
    let minutes = |most: u64| args["minutes"].as_u64().unwrap_or(1).clamp(1, most);
    let text = |name: &str| args[name].as_str().unwrap_or("").to_owned();
    Some(match op {
        "status" => (json!({ "op": "status" }), false),
        "off" => (json!({ "op": "off" }), false),
        "on" => (json!({ "op": "on", "pid": pid, "minutes": minutes(LONGEST_ON) }), true),
        "acknowledge" => (json!({ "op": "acknowledge", "pid": pid }), true),
        "extend" => (json!({ "op": "extend", "pid": pid, "minutes": minutes(LONGEST_ON) }), true),
        "sudo" => (json!({ "op": "sudo", "pid": pid, "minutes": minutes(LONGEST_SUDO) }), true),
        "allow-folder" => {
            let write = args["write"].as_bool().unwrap_or(false);
            (json!({ "op": "allow-folder", "pid": pid, "id": text("id"), "write": write }), true)
        }
        "deny-folder" => (json!({ "op": "deny-folder", "id": text("id") }), false),
        "remove-folder" => (json!({ "op": "remove-folder", "path": text("path") }), false),
        "share-folder" => {
            let write = args["write"].as_bool().unwrap_or(false);
            (json!({ "op": "share-folder", "pid": pid, "path": text("path"), "write": write }), true)
        }
        "allow-chat" => (json!({ "op": "allow-chat", "pid": pid, "threadId": text("threadId") }), true),
        "deny-chat" => (json!({ "op": "deny-chat", "threadId": text("threadId") }), false),
        "remove-chat" => (json!({ "op": "remove-chat", "threadId": text("threadId") }), false),
        "add-chat" => {
            (json!({ "op": "add-chat", "pid": pid, "threadId": text("threadId"), "chat": text("chat") }), true)
        }
        _ => return None,
    })
}

/// Whether `omp-app-device setup` ran here: its guard is enabled.
pub fn is_set_up() -> bool {
    Command::new("systemctl")
        .args(["is-enabled", "--quiet", "omp-app-device-guard.service"])
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

/// The name agents reach this computer by: its host name in the letters, digits and dashes a name may hold.
pub fn computer_name_of(host: &str) -> String {
    let name: String =
        host.trim().to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let name: String = name.trim_matches('-').chars().take(31).collect();
    if name.is_empty() {
        "computer".to_owned()
    } else {
        name
    }
}

pub fn computer_name() -> String {
    computer_name_of(&std::fs::read_to_string("/etc/hostname").unwrap_or_default())
}

/// The server this computer is linked to, from its agent: `{ server, alias }`, or null while not linked; an error while
/// the agent does not answer.
pub fn linked() -> Result<Value, String> {
    ask(&json!({ "op": "status" })).map(|status| status["enrolled"].clone())
}

/// What the panel shows for this computer: whether the parts are installed, set up, which server it is linked to, and
/// whether that is the window's server (`here`).
pub fn here(origin: Option<&str>) -> Value {
    let set_up = is_set_up();
    let linked = if set_up { linked().unwrap_or(Value::Null) } else { Value::Null };
    let here = origin.is_some() && linked["server"].as_str() == origin;
    json!({
        "installed": Path::new(PROGRAM).exists(),
        "setUp": set_up,
        "linked": linked,
        "here": here,
        "name": computer_name(),
    })
}

/// Whether `origin` is this computer's own server: agent access lets agents of a server on another computer in.
pub fn is_this_computer(origin: &str) -> bool {
    let host = url::Url::parse(origin).ok().and_then(|url| url.host_str().map(str::to_owned)).unwrap_or_default();
    matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]")
}

fn push(answer: &mut Value, list: &str, line: &str) {
    if !answer[list].is_array() {
        answer[list] = json!([]);
    }
    if let Some(items) = answer[list].as_array_mut() {
        items.push(json!(line));
    }
}

/// One click in the panel: sets agent access up on this computer (an administrator's password, asked by the system),
/// starts the person's agent, and links the computer to `origin`, the window's server, with a one-time code from that
/// server. Access stays off. A computer linked to another server moves here only when asked to (`moving`), after an
/// administrator's password: the server it was linked to forgets it, then it links here. One set up but linked to no
/// server is linked only after an administrator's password again; one linked to this server is linked again without.
/// Answers `{ ok, problems, changes, linked }`; blocks (run it off the window's thread).
pub fn set_up_here(origin: &str, code: &str, moving: bool) -> Result<Value, String> {
    if is_this_computer(origin) {
        return Err(
            "This window shows the app's server on this computer; agent access lets agents of a server on another computer in here."
                .to_owned(),
        );
    }
    let mut answer = json!({ "ok": true, "problems": [], "changes": [] });
    let fresh = !is_set_up();
    if fresh {
        answer = as_administrator("setup")?;
        if answer["ok"] != json!(true) {
            return Ok(answer);
        }
    }
    if !agent_service(true) {
        answer["ok"] = json!(false);
        push(&mut answer, "problems", "Your agent did not start (omp-app-device.service).");
        return Ok(answer);
    }
    // The agent just started: its control socket comes up within moments.
    let started = Instant::now();
    while UnixStream::connect(socket_path()).is_err() && started.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(200));
    }
    let was = linked().map_err(|reason| format!("Your agent did not answer: {reason}"))?;
    match was["server"].as_str() {
        Some(server) if server != origin => {
            if !moving {
                return Err(format!(
                    "This computer is linked to {server}. Move agent access to this server to link it here instead."
                ));
            }
            if !fresh {
                answer = as_administrator("setup")?;
                if answer["ok"] != json!(true) {
                    return Ok(answer);
                }
            }
            let _ = ask(&json!({ "op": "off" }));
            match ask(&json!({ "op": "leave" })) {
                Ok(_) => push(&mut answer, "changes", &format!("unlinked this computer from {server}")),
                Err(reason) => push(
                    &mut answer,
                    "changes",
                    &format!(
                        "unlinked this computer from {server}, which could not be told ({reason}): it may still list this computer"
                    ),
                ),
            }
        }
        Some(_) => {}
        None if fresh => {}
        None => {
            answer = as_administrator("setup")?;
            if answer["ok"] != json!(true) {
                return Ok(answer);
            }
        }
    }
    let name = computer_name();
    // A setup just now restarted the guard: until it answers, the agent says so before it asks the server anything (the
    // code is not spent), so the link is tried again for a while.
    let enroll = || ask(&json!({ "op": "enroll", "server": origin, "code": code.trim(), "alias": name }));
    let started = Instant::now();
    let mut linked_now = enroll();
    while matches!(&linked_now, Err(reason) if reason.contains("the guard is not running"))
        && started.elapsed() < Duration::from_secs(20)
    {
        std::thread::sleep(Duration::from_millis(500));
        linked_now = enroll();
    }
    match linked_now {
        Ok(_) => push(&mut answer, "changes", &format!("linked this computer to {origin} as {name}")),
        Err(reason) => {
            answer["ok"] = json!(false);
            push(&mut answer, "problems", &format!("This computer could not be linked: {reason}"));
        }
    }
    answer["linked"] = linked().unwrap_or(Value::Null);
    Ok(answer)
}

/// `omp-app-device setup` or `remove` as root, through pkexec: the system asks an administrator's password.
pub fn as_administrator(action: &str) -> Result<Value, String> {
    static RUNNING: AtomicBool = AtomicBool::new(false);
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("Agent access is already being set up or removed.".to_owned());
    }
    // pkexec from its own path, never one found on the person's PATH.
    let done = Command::new("/usr/bin/pkexec").args([PROGRAM, action, "--json"]).output();
    RUNNING.store(false, Ordering::SeqCst);
    let done = done.map_err(|_| "pkexec is not installed: sudo apt install pkexec".to_owned())?;
    match done.status.code() {
        Some(126) => return Err("The password was not given.".to_owned()),
        // pkexec's 127: not authorized, or no password dialog could be shown (no polkit agent); its words say which.
        Some(127) => {
            let why = String::from_utf8_lossy(&done.stderr).trim().to_owned();
            return Err(if why.is_empty() {
                "The administrator's password could not be asked for, or was refused.".to_owned()
            } else {
                format!("The administrator's password could not be asked for, or was refused: {why}")
            });
        }
        _ => {}
    }
    let out = String::from_utf8_lossy(&done.stdout);
    let answer =
        out.lines().rev().find(|line| line.starts_with('{')).ok_or_else(|| format!("omp-app-device {action} did not answer."))?;
    serde_json::from_str(answer).map_err(|error| error.to_string())
}

/// The person's agent (a user service of theirs: no administrator needed), on or off.
fn agent_service(on: bool) -> bool {
    let verb = if on { "enable" } else { "disable" };
    Command::new("systemctl")
        .args(["--user", verb, "--now", "omp-app-device.service"])
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

/// Removes agent access from this computer: access off, then everything setup made (an administrator's password).
pub fn remove() -> Result<Value, String> {
    let _ = ask(&json!({ "op": "off" }));
    let answer = as_administrator("remove")?;
    agent_service(false);
    Ok(answer)
}

/// Follows the agent's `watch` stream on a thread of its own for as long as the app runs, giving each event to `take`;
/// when the agent stops, `take` gets access off (`{"type":"state","state":{"on":false},"linked":false}`) and
/// `{"type":"gone"}`, and the stream is asked for again every 3 seconds.
pub fn watch(take: impl Fn(Value) + Send + 'static) {
    std::thread::spawn(move || loop {
        if let Ok(stream) = UnixStream::connect(socket_path()) {
            if let Ok(mut writer) = stream.try_clone() {
                if writer.write_all(b"{\"op\":\"watch\"}\n").is_ok() {
                    for line in BufReader::new(stream).lines() {
                        let Ok(line) = line else { break };
                        if let Ok(event) = serde_json::from_str::<Value>(&line) {
                            take(event);
                        }
                    }
                }
            }
            take(json!({ "type": "state", "state": { "on": false }, "linked": false }));
            take(json!({ "type": "gone" }));
        }
        std::thread::sleep(Duration::from_secs(3));
    });
}

/// A session's output, as the panel's text: each stream's bytes decoded as UTF-8 across pieces (a character split
/// between two pieces is kept until the rest comes; bytes that are no UTF-8 show as U+FFFD), as the web panel's
/// `TextDecoder` does.
#[derive(Default)]
pub struct Outputs {
    carry: std::collections::HashMap<u64, Vec<u8>>,
}

impl Outputs {
    /// The text of one `output` piece (base64) of `stream`; empty for a piece that is not base64.
    pub fn text(&mut self, stream: u64, base64: &str) -> String {
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(base64) else { return String::new() };
        let carry = self.carry.entry(stream).or_default();
        carry.extend_from_slice(&bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(carry) {
                Ok(text) => {
                    out.push_str(text);
                    carry.clear();
                    return out;
                }
                Err(error) => {
                    let valid = error.valid_up_to();
                    out.push_str(std::str::from_utf8(&carry[..valid]).unwrap_or_default());
                    match error.error_len() {
                        None => {
                            carry.drain(..valid);
                            return out;
                        }
                        Some(length) => {
                            out.push('\u{FFFD}');
                            carry.drain(..valid + length);
                        }
                    }
                }
            }
        }
    }

    /// An event as the window takes it: a wrapper `output` event's `bytes` replaced by its `text`.
    pub fn view(&mut self, mut event: Value) -> Value {
        if event["type"] == "wrapper" && event["event"]["type"] == "output" {
            let stream = event["event"]["stream"].as_u64().unwrap_or(0);
            let text = self.text(stream, event["event"]["bytes"].as_str().unwrap_or(""));
            if let Some(inner) = event["event"].as_object_mut() {
                inner.remove("bytes");
                inner.insert("text".into(), json!(text));
            }
        }
        event
    }
}

/// One request as its notification says it: its key (`chat:<thread>`, `folder:<id>`), the summary and the body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RequestNotice {
    pub key: String,
    pub summary: String,
    pub body: String,
}

/// The chats asking to reach this computer, as the agent's `chats` event lists them.
pub fn chat_requests(chats: &Value) -> Vec<RequestNotice> {
    let empty = Vec::new();
    chats["requests"]
        .as_array()
        .unwrap_or(&empty)
        .iter()
        .filter_map(|request| {
            let thread = request["threadId"].as_str()?;
            let chat = notification_text(request["chat"].as_str().unwrap_or("A chat"), 120);
            let server = request["server"].as_str().unwrap_or("");
            let host = notification_text(server.split("://").nth(1).unwrap_or(server).trim_end_matches('/'), 80);
            Some(RequestNotice {
                key: format!("chat:{thread}"),
                summary: "A chat asks to reach this computer".to_owned(),
                body: format!(
                    "\u{201c}{chat}\u{201d} on {host}. Click to open Agent access, where Allow asks your password."
                ),
            })
        })
        .collect()
}

/// The agents' folder requests, as the agent's `folders` event lists them.
pub fn folder_requests(folders: &Value) -> Vec<RequestNotice> {
    let empty = Vec::new();
    folders["asks"]
        .as_array()
        .unwrap_or(&empty)
        .iter()
        .filter_map(|ask| {
            let id = ask["id"].as_str()?;
            let path = notification_text(ask["path"].as_str().unwrap_or(""), 200);
            let how = if ask["write"].as_bool().unwrap_or(false) { "read and change" } else { "read" };
            let why = notification_text(ask["why"].as_str().unwrap_or(""), 300);
            let reason = if why.is_empty() { String::new() } else { format!(": {why}") };
            let (who, from) = match ask["chat"].as_str() {
                Some(chat) => ("A chat", format!("\u{201c}{}\u{201d} asks for ", notification_text(chat, 120))),
                None => ("An agent", String::new()),
            };
            Some(RequestNotice {
                key: format!("folder:{id}"),
                summary: format!("{who} asks to {how} a folder"),
                body: format!("{from}{path}{reason}. Click to open Agent access, where Allow asks your password."),
            })
        })
        .collect()
}

/// A text as a notification body: notification services may read the body as markup, so `&`, `<` and `>` are escaped
/// and control characters dropped; at most `most` characters.
pub fn notification_text(text: &str, most: usize) -> String {
    let mut out = String::new();
    for character in text.chars().filter(|each| !each.is_control()).take(most) {
        match character {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            other => out.push(other),
        }
    }
    out
}

/// "Agent access on · 1 h 42 min left", from the seconds left the agent last gave (None: no deadline known).
pub fn tray_text(left: Option<u64>) -> String {
    match left {
        Some(left) => {
            let (hours, minutes) = (left / 3600, (left % 3600).div_ceil(60).min(59));
            if hours > 0 {
                format!("Agent access on · {hours} h {minutes} min left")
            } else {
                format!("Agent access on · {minutes} min left")
            }
        }
        None => "Agent access on".to_owned(),
    }
}

/// The lasting notification while an agent session runs: what it runs, and the chat it is for when the server said.
pub fn session_notice(event: &Value) -> Option<String> {
    if event["type"] != "wrapper" || event["event"]["type"] != "start" {
        return None;
    }
    let command = notification_text(event["event"]["command"].as_str().unwrap_or(""), 200);
    Some(match event["chat"].as_str() {
        Some(chat) => format!("\u{201c}{}\u{201d}: {command}", notification_text(chat, 120)),
        None => command,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_on_any_server_controls_this_computers_agent_access() {
        let linked = json!({ "server": "https://a.example:8445", "alias": "laptop" });
        for origin in ["https://a.example:8445", "https://b.example:8445", "http://127.0.0.1:4317"] {
            assert_eq!(refused(Some(origin), Some(&linked), false), None, "{origin}");
        }
        // No server: refused, also for Remove.
        assert!(refused(None, Some(&linked), true).is_some());
        // Linked to no server: only Remove goes ahead.
        assert!(refused(Some("https://a.example:8445"), Some(&Value::Null), false).is_some());
        assert_eq!(refused(Some("https://a.example:8445"), Some(&Value::Null), true), None);
        // The agent did not answer: never taken as linked to nothing, so not even Remove goes ahead.
        assert!(refused(Some("https://a.example:8445"), None, true).is_some());
    }

    #[test]
    fn the_agents_answer_line() {
        assert_eq!(answer_of("ok {\"on\":true}"), Ok(json!({ "on": true })));
        assert_eq!(answer_of("ok"), Ok(Value::Null));
        assert_eq!(answer_of("error turn agent access off first"), Err("turn agent access off first".to_owned()));
        assert_eq!(answer_of(""), Err("The agent did not answer.".to_owned()));
    }

    #[test]
    fn each_action_is_the_agents_request_with_this_process_and_capped_lengths() {
        let (on, password) = request_for("on", &json!({ "minutes": 9999 }), 42).unwrap();
        assert_eq!(on, json!({ "op": "on", "pid": 42, "minutes": 480 }));
        assert!(password);
        assert_eq!(request_for("sudo", &json!({ "minutes": 0 }), 42).unwrap().0["minutes"], 1);
        assert_eq!(request_for("sudo", &json!({ "minutes": 60 }), 42).unwrap().0["minutes"], 30);
        let (folder, password) = request_for("allow-folder", &json!({ "id": "0123456789abcdef", "write": true }), 7).unwrap();
        assert_eq!(folder, json!({ "op": "allow-folder", "pid": 7, "id": "0123456789abcdef", "write": true }));
        assert!(password);
        let (deny, password) = request_for("deny-chat", &json!({ "threadId": "t1" }), 7).unwrap();
        assert_eq!(deny, json!({ "op": "deny-chat", "threadId": "t1" }));
        assert!(!password);
        assert!(request_for("enroll", &json!({}), 7).is_none());
        assert!(request_for("leave", &json!({}), 7).is_none());
    }

    #[test]
    fn the_computers_name_is_its_host_name_as_a_name_may_hold_it() {
        assert_eq!(computer_name_of("Barrys-Laptop.local\n"), "barrys-laptop-local");
        assert_eq!(computer_name_of("--x--"), "x");
        assert_eq!(computer_name_of("\n"), "computer");
        assert_eq!(computer_name_of(&"a".repeat(40)).len(), 31);
    }

    #[test]
    fn this_computers_own_server_is_not_one_agent_access_links_to() {
        assert!(is_this_computer("http://127.0.0.1:4317"));
        assert!(is_this_computer("http://localhost:4317"));
        assert!(is_this_computer("http://[::1]:4317"));
        assert!(!is_this_computer("https://devbox.tail1234.ts.net"));
    }

    #[test]
    fn a_session_text_shows_as_text_in_a_notification_never_as_markup() {
        assert_eq!(
            notification_text("curl <a href=\"x\">a & b</a>\u{1b}[2J", 200),
            "curl &lt;a href=\"x\"&gt;a &amp; b&lt;/a&gt;[2J"
        );
        assert_eq!(notification_text("abcdef", 3), "abc");
        let start = json!({ "type": "wrapper", "chat": "Fix <it>", "event": { "type": "start", "command": "ls -la" } });
        assert_eq!(session_notice(&start).as_deref(), Some("\u{201c}Fix &lt;it&gt;\u{201d}: ls -la"));
        assert_eq!(session_notice(&json!({ "type": "wrapper", "event": { "type": "end" } })), None);
    }

    #[test]
    fn each_waiting_request_is_one_notification_keyed_by_its_request_and_shown_as_text() {
        let chats = json!({ "requests": [
            { "threadId": "t1", "chat": "Fix <b>it</b>", "server": "https://server.example:8443/", "askedAt": "x" },
            { "chat": "no thread id: skipped" },
        ], "granted": [] });
        let listed = chat_requests(&chats);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].key, "chat:t1");
        assert_eq!(listed[0].summary, "A chat asks to reach this computer");
        assert!(listed[0].body.starts_with("\u{201c}Fix &lt;b&gt;it&lt;/b&gt;\u{201d} on server.example:8443."));
        assert!(listed[0].body.ends_with("Click to open Agent access, where Allow asks your password."));

        let folders = json!({ "asks": [
            { "id": "a1", "path": "~/Documents", "write": false, "why": "read the notes", "server": null },
            { "id": "a2", "path": "~/code", "write": true, "why": "", "server": null, "chat": "Fix <b>it</b>" },
        ], "shared": [] });
        let asked = folder_requests(&folders);
        assert_eq!(asked.iter().map(|each| each.key.as_str()).collect::<Vec<_>>(), ["folder:a1", "folder:a2"]);
        assert_eq!(asked[0].summary, "An agent asks to read a folder");
        assert!(asked[0].body.starts_with("~/Documents: read the notes. Click"));
        assert_eq!(asked[1].summary, "A chat asks to read and change a folder");
        assert!(asked[1].body.starts_with("\u{201c}Fix &lt;b&gt;it&lt;/b&gt;\u{201d} asks for ~/code. Click"));
        assert!(folder_requests(&json!({})).is_empty());
        assert!(chat_requests(&json!({})).is_empty());
    }

    #[test]
    fn the_tray_says_the_time_left() {
        assert_eq!(tray_text(None), "Agent access on");
        assert_eq!(tray_text(Some(6120)), "Agent access on · 1 h 42 min left");
        assert_eq!(tray_text(Some(90)), "Agent access on · 2 min left");
        // As the Tauri tray: the minutes part is capped at 59, so a minute short of the hour reads "1 h 0 min".
        assert_eq!(tray_text(Some(3600)), "Agent access on · 1 h 0 min left");
    }

    #[test]
    fn a_sessions_output_is_text_across_pieces() {
        let encode = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
        let mut outputs = Outputs::default();
        // "é" (0xC3 0xA9) split between two pieces, on one stream; another stream is its own.
        assert_eq!(outputs.text(1, &encode(b"caf\xC3")), "caf");
        assert_eq!(outputs.text(2, &encode(b"ok")), "ok");
        assert_eq!(outputs.text(1, &encode(b"\xA9!")), "é!");
        // Bytes that are no UTF-8 show as U+FFFD; a piece that is not base64 is nothing.
        assert_eq!(outputs.text(3, &encode(b"a\xFFb")), "a\u{FFFD}b");
        assert_eq!(outputs.text(3, "%%%"), "");
        let event = json!({ "type": "wrapper", "event": { "type": "output", "stream": 4, "bytes": encode(b"hi") } });
        assert_eq!(outputs.view(event), json!({ "type": "wrapper", "event": { "type": "output", "stream": 4, "text": "hi" } }));
    }
}
