//! This computer's agent access for the whole app (one per process, whatever the windows): the agent's `watch` stream
//! followed once, as the Tauri window follows it (`apps/desktop/src-tauri/src/access.rs` `watch`/`take`), and what it
//! tells given to every window (`accessEvent`; a session's output as text), the tray's line (`accessTray`, empty while
//! access is off), a lasting notification while an agent session runs, a plain one for the agent's notices, and one per
//! request waiting for the person, taken away once it is answered; a click on that one opens the Agent access panel.

use crate::runtime::runtime;
use crate::session::{each_window, newest_window};
use cxx_qt_lib::QString;
use omp_core::access::{self, Outputs, RequestNotice};
use omp_core::notify::{self, Style};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Default)]
struct Hub {
    outputs: Outputs,
    /// When access turns off by itself, as the agent last said; None while off.
    deadline: Option<Instant>,
    on: bool,
    /// The notifications shown for requests that wait for the person, by request (`chat:<thread>`, `folder:<id>`).
    requests: HashMap<String, u32>,
    /// The last status-bearing events, for a window opened later: the state, the chats and the folders.
    last: HashMap<String, Value>,
}

fn hub() -> &'static Mutex<Hub> {
    static HUB: OnceLock<Mutex<Hub>> = OnceLock::new();
    HUB.get_or_init(|| Mutex::new(Hub::default()))
}

/// Starts following the agent, once for the app: the first window's start calls it; later ones get what was last told.
pub fn start() {
    static STARTED: OnceLock<Instant> = OnceLock::new();
    if STARTED.set(Instant::now()).is_err() {
        resend();
        return;
    }
    access::watch(take);
    // The minutes left count down without a word from the agent.
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(30));
        tell_tray();
    });
    // A click on a request's notification brings the newest window forward on the Agent access panel.
    runtime().spawn(notify::on_action(|id, _action| {
        let ours = hub().lock().unwrap().requests.values().any(|each| *each == id);
        if ours {
            open_panel();
        }
    }));
}

/// A window made later gets the state, the chats and the folders as last told.
fn resend() {
    let last: Vec<Value> = hub().lock().unwrap().last.values().cloned().collect();
    for event in last {
        tell_windows(&event);
    }
    tell_tray();
}

fn tell_windows(event: &Value) {
    let text = event.to_string();
    each_window(move |session| session.access_event(QString::from(text.as_str())));
}

fn tray_line() -> String {
    let hub = hub().lock().unwrap();
    if !hub.on {
        return String::new();
    }
    access::tray_text(hub.deadline.map(|until| until.saturating_duration_since(Instant::now()).as_secs()))
}

fn tell_tray() {
    let line = tray_line();
    each_window(move |mut session| session.as_mut().set_access_tray(QString::from(line.as_str())));
}

fn open_panel() {
    newest_window(|session| session.show_panel(QString::from("access")));
}

/// One event of the agent's stream.
fn take(event: Value) {
    let event = hub().lock().unwrap().outputs.view(event);
    match event["type"].as_str() {
        Some("state") => {
            let on = event["state"]["on"].as_bool().unwrap_or(false);
            let left = event["leftSeconds"].as_u64();
            {
                let mut hub = hub().lock().unwrap();
                hub.on = on;
                hub.deadline = left.filter(|_| on).map(|left| Instant::now() + Duration::from_secs(left));
                hub.last.insert("state".into(), event.clone());
            }
            tell_tray();
        }
        Some("wrapper") => {
            if let Some(body) = access::session_notice(&event) {
                runtime().spawn(async move {
                    let _ = notify::notify_as("Lantern agent is controlling this computer", &body, Style::Lasting).await;
                });
            }
        }
        // A request's own notification comes from the `chats` and `folders` events, so its notice is not shown.
        Some("notice") if event["kind"] == "request" => {}
        Some("notice") => {
            let text = access::notification_text(event["text"].as_str().unwrap_or(""), 600);
            runtime().spawn(async move {
                let _ = notify::notify("Agent access", &text).await;
            });
        }
        Some("chats") => {
            hub().lock().unwrap().last.insert("chats".into(), event.clone());
            let waiting = access::chat_requests(&event["chats"]);
            open_if_just_started(!waiting.is_empty());
            keep_request_notifications("chat:", waiting);
        }
        Some("folders") => {
            hub().lock().unwrap().last.insert("folders".into(), event.clone());
            let waiting = access::folder_requests(&event["folders"]);
            open_if_just_started(!waiting.is_empty());
            keep_request_notifications("folder:", waiting);
        }
        // The agent stopped: its requests are gone with it.
        Some("gone") => keep_request_notifications("", Vec::new()),
        _ => {}
    }
    tell_windows(&event);
}

/// The app was started while a request waits (most likely from the agent's own notification of it, whose click starts
/// the app): it opens on the Agent access panel, once, a few seconds in.
fn open_if_just_started(waiting: bool) {
    static STARTED: OnceLock<Instant> = OnceLock::new();
    static OPENED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let started = *STARTED.get_or_init(Instant::now);
    if waiting && started.elapsed() < Duration::from_secs(20) && !OPENED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_secs(4));
            open_panel();
        });
    }
}

/// Shows a notification for each request of this kind (`prefix`) that has none yet, and takes away those of requests no
/// longer waiting. An empty prefix is every kind. A request's key is kept at once (its notification's id once the
/// desktop gives it, 0 until then), so a second event meanwhile never shows it twice.
fn keep_request_notifications(prefix: &str, waiting: Vec<RequestNotice>) {
    let (gone, new) = {
        let mut hub = hub().lock().unwrap();
        let keys: Vec<String> = hub
            .requests
            .keys()
            .filter(|key| key.starts_with(prefix) && !waiting.iter().any(|each| &each.key == *key))
            .cloned()
            .collect();
        let gone: Vec<u32> = keys.iter().filter_map(|key| hub.requests.remove(key)).filter(|id| *id != 0).collect();
        let new: Vec<RequestNotice> = waiting.into_iter().filter(|each| !hub.requests.contains_key(&each.key)).collect();
        for each in &new {
            hub.requests.insert(each.key.clone(), 0);
        }
        (gone, new)
    };
    runtime().spawn(async move {
        for id in gone {
            notify::close(id).await;
        }
        for each in new {
            let Ok(id) = notify::notify_as(&each.summary, &each.body, Style::Request).await else { continue };
            let kept = match hub().lock().unwrap().requests.get_mut(&each.key) {
                Some(kept) => {
                    *kept = id;
                    true
                }
                None => false,
            };
            // Answered while the desktop was showing it: taken away again.
            if !kept {
                notify::close(id).await;
            }
        }
    });
}
