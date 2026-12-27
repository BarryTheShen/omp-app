//! The chats that are not on screen are kept current on this computer: which are asked for, how, and what their copies
//! hold after.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use omp_core::client::Connection;
use omp_core::current::{refresh_grown, refresh_listed, Chat};
use omp_core::kept::{extend_chat, keep_chat, kept_chat, kept_end, settle};
use omp_core::protocol::ClientInfo;
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

type Calls = Arc<Mutex<Vec<(String, Value)>>>;

/// A server whose files hold `after` past any copy: `readEntryWindows` answers with it, except for the files named
/// `full-…`, which its answer has no room for; `readEntryWindow` answers with a whole window.
async fn server() -> (Connection, Calls) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let calls = Calls::default();
    let told = Arc::clone(&calls);
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut socket = tokio_tungstenite::accept_hdr_async(stream, |request: &Request, mut response: Response| {
            let asked = request.headers().get("sec-websocket-protocol").and_then(|v| v.to_str().ok()).unwrap_or("");
            let first = asked.split(',').next().unwrap_or("").trim().to_owned();
            response.headers_mut().insert("sec-websocket-protocol", first.parse().unwrap());
            Ok(response)
        })
        .await
        .unwrap();
        let _hello = socket.next().await;
        let here = json!({ "state": "available" });
        let welcome = json!({ "type": "welcome", "protocol": "omp-app/1", "instanceId": "i", "serverVersion": "t",
            "omp": null, "capabilities": { "host.windows-batch": here, "host.window-since": here } });
        let _ = socket.send(Message::text(welcome.to_string())).await;
        while let Some(Ok(Message::Text(text))) = socket.next().await {
            let frame: Value = serde_json::from_str(&text).unwrap();
            let Some(method) = frame["method"].as_str() else { continue };
            told.lock().unwrap().push((method.to_owned(), frame["args"].clone()));
            let value = if method == "readEntryWindows" {
                let windows = frame["args"]["windows"].as_array().unwrap().iter().map(|window| {
                    let file = window["sessionFile"].as_str().unwrap();
                    if file.starts_with("/full-") {
                        return Value::Null;
                    }
                    json!({ "sessionFile": file, "entries": [{ "id": "after" }], "hasOlder": true, "since": "found" })
                });
                json!({ "windows": windows.collect::<Vec<_>>() })
            } else {
                json!({ "entries": [{ "id": "first" }, { "id": "last" }], "hasOlder": false })
            };
            let answer = json!({ "type": "result", "id": frame["id"], "ok": true, "value": value });
            let _ = socket.send(Message::text(answer.to_string())).await;
        }
    });
    let me = ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() };
    (Connection::open(&origin, KEY, me, Duration::from_secs(10)).await.unwrap(), calls)
}

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("omp-current-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn chat(id: &str, version: Option<&str>) -> Chat {
    Chat { id: id.into(), file: format!("/{id}.jsonl"), version: version.map(str::to_owned) }
}

fn held(dir: &std::path::Path, id: &str) -> Vec<String> {
    let entries = kept_chat(dir, id).map(|(entries, _)| entries).unwrap_or_default();
    entries.iter().map(|entry| entry["id"].as_str().unwrap().to_owned()).collect()
}

/// The files each read asked for, with the entry it reads on from.
fn asked(calls: &Calls) -> Vec<(String, Vec<(String, Value)>)> {
    let one = |window: &Value| (window["sessionFile"].as_str().unwrap().to_owned(), window["since"].clone());
    calls
        .lock()
        .unwrap()
        .iter()
        .map(|(method, args)| match args["windows"].as_array() {
            Some(windows) => (method.clone(), windows.iter().map(one).collect()),
            None => (method.clone(), vec![one(args)]),
        })
        .collect()
}

#[tokio::test]
async fn the_lists_chats_that_changed_are_read_from_their_copies_on_and_the_others_whole() {
    let dir = folder("listed");
    keep_chat(&dir, "behind", &[json!({ "id": "b1" })], false, Some("v1"));
    keep_chat(&dir, "current", &[json!({ "id": "c1" })], false, Some("v2"));
    keep_chat(&dir, "shown", &[json!({ "id": "s1" })], false, None);
    let (connection, calls) = server().await;
    let chats = [chat("behind", Some("v2")), chat("current", Some("v2")), chat("shown", Some("v2")), chat("new", Some("v1"))];
    refresh_listed(&connection, &dir, &chats, &|id| id == "shown").await.unwrap();
    assert_eq!(asked(&calls), [
        ("readEntryWindows".to_owned(), vec![("/behind.jsonl".to_owned(), json!("b1"))]),
        ("readEntryWindow".to_owned(), vec![("/new.jsonl".to_owned(), Value::Null)]),
    ]);
    assert_eq!(held(&dir, "behind"), ["b1", "after"]);
    assert_eq!(held(&dir, "new"), ["first", "last"]);
    // Each copy says which version of its file it was read at: nothing is asked for again until the list says otherwise.
    assert_eq!(kept_end(&dir, "behind").unwrap().version.as_deref(), Some("v2"));
    calls.lock().unwrap().clear();
    refresh_listed(&connection, &dir, &chats, &|id| id == "shown").await.unwrap();
    assert_eq!(asked(&calls), []);
    settle();
    std::fs::remove_dir_all(&dir).unwrap();
}

#[tokio::test]
async fn chats_that_grew_are_read_together_and_one_the_answer_had_no_room_for_again() {
    let dir = folder("grown");
    keep_chat(&dir, "one", &[json!({ "id": "o1" })], false, None);
    keep_chat(&dir, "full-two", &[json!({ "id": "t1" })], false, None);
    let (connection, calls) = server().await;
    let nowhere = |_: &str| false;
    // A chat with no copy here is not read: it is not one the person has looked at, nor of the list's first.
    let again = refresh_grown(&connection, &dir, vec![chat("one", None), chat("full-two", None), chat("unknown", None)], &nowhere).await;
    assert_eq!(asked(&calls), [("readEntryWindows".to_owned(), vec![
        ("/one.jsonl".to_owned(), json!("o1")), ("/full-two.jsonl".to_owned(), json!("t1")),
    ])]);
    assert_eq!(held(&dir, "one"), ["o1", "after"]);
    assert_eq!(again, [chat("full-two", None)]);
    // An answer that brings nothing at all was not full: that file cannot be read, and is not asked for forever.
    assert_eq!(refresh_grown(&connection, &dir, again, &nowhere).await, []);
    settle();
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn what_came_after_a_copy_joins_it_only_while_it_still_ends_there() {
    let dir = folder("extend");
    keep_chat(&dir, "chat", &[json!({ "id": "a" })], true, None);
    extend_chat(&dir, "chat", "a", vec![json!({ "id": "b" })], None);
    assert_eq!(held(&dir, "chat"), ["a", "b"]);
    // The chat was opened meanwhile and kept more itself.
    extend_chat(&dir, "chat", "a", vec![json!({ "id": "x" })], None);
    assert_eq!(held(&dir, "chat"), ["a", "b"]);
    assert!(kept_chat(&dir, "chat").unwrap().1);
    settle();
    std::fs::remove_dir_all(&dir).unwrap();
}
