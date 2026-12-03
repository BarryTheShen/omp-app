//! The app's link to its server for QML: whether it is paired, connected or offline, the server's address, what went
//! wrong, and the launch folder's chats. The work runs on a Tokio runtime (`omp_core`); each result is handed to the Qt
//! thread (`cxx_qt::Threading`), where the properties change and QML redraws.
//!
//! - At start the server and key are read from the keyring: with one the app connects, without one it shows pairing.
//! - A lost link is tried again after `Backoff`'s wait; a refusal as not paired (the pairing was ended on another
//!   device) forgets the key and shows pairing with the reason.
//! - Pairing with a one-time code keeps the key in the keyring, then connects.

#[cxx_qt::bridge]
pub mod qobject {
    unsafe extern "C++" {
        include!("cxx-qt-lib/qstring.h");
        type QString = cxx_qt_lib::QString;
    }

    extern "RustQt" {
        #[qobject]
        #[qml_element]
        /// "starting", "unpaired", "pairing", "connecting", "connected" or "offline".
        #[qproperty(QString, state)]
        /// The paired server's address, empty when there is none.
        #[qproperty(QString, server)]
        /// What went wrong last, in words for the person; empty when nothing did.
        #[qproperty(QString, problem)]
        /// The launch folder's chats as JSON (`[{id, title, updatedAt, running}]`), newest first.
        #[qproperty(QString, chats)]
        /// The server's launch folder.
        #[qproperty(QString, folder)]
        type Session = super::SessionRust;

        /// Reads the keyring and connects, or shows pairing.
        #[qinvokable]
        fn start(self: Pin<&mut Session>);

        /// Pairs with the server at `address` with a one-time `code`.
        #[qinvokable]
        #[cxx_name = "pairWithCode"]
        fn pair_with_code(self: Pin<&mut Session>, address: &QString, code: &QString);

        /// Forgets the server and its key, and shows pairing.
        #[qinvokable]
        fn forget(self: Pin<&mut Session>);
    }

    impl cxx_qt::Threading for Session {}
}

use crate::runtime::runtime;
use core::pin::Pin;
use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::QString;
use omp_core::backoff::Backoff;
use omp_core::client::{Connection, Ended};
use omp_core::keystore::{self, SavedServer};
use omp_core::origin::server_origin;
use omp_core::pairing::{CodeEntered, Pairing, PairingError};
use omp_core::protocol::ClientInfo;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

#[derive(Default)]
pub struct SessionRust {
    state: QString,
    server: QString,
    problem: QString,
    chats: QString,
    folder: QString,
    /// Each start, pairing or forget takes a new number; work of an older one stops at its next step.
    generation: Arc<AtomicU64>,
}

type Qt = cxx_qt::CxxQtThread<qobject::Session>;

/// One change for the Qt thread to make.
enum Change {
    State(&'static str),
    Server(String),
    Problem(String),
    Chats { folder: String, chats: String },
}

fn apply(qt: &Qt, generation: &Arc<AtomicU64>, mine: u64, changes: Vec<Change>) {
    let current = Arc::clone(generation);
    let _ = qt.queue(move |mut session: Pin<&mut qobject::Session>| {
        if current.load(Ordering::SeqCst) != mine {
            return;
        }
        for change in changes {
            match change {
                Change::State(state) => session.as_mut().set_state(QString::from(state)),
                Change::Server(origin) => session.as_mut().set_server(QString::from(origin.as_str())),
                Change::Problem(words) => session.as_mut().set_problem(QString::from(words.as_str())),
                Change::Chats { folder, chats } => {
                    session.as_mut().set_folder(QString::from(folder.as_str()));
                    session.as_mut().set_chats(QString::from(chats.as_str()));
                }
            }
        }
    });
}

fn me() -> ClientInfo {
    ClientInfo { name: "@omp-app/desktop".into(), version: env!("CARGO_PKG_VERSION").into() }
}

/// The name the server lists this computer under: "omp desktop on <hostname>".
fn device_name() -> String {
    let host = std::fs::read_to_string("/etc/hostname").unwrap_or_default();
    let host = host.trim();
    if host.is_empty() { "omp desktop".into() } else { format!("omp desktop on {host}") }
}

/// A chat's title as the chat list shows it: its own words, else the first message, else "New chat".
fn chat_title(session: &Value) -> String {
    ["displayTitle", "title", "firstPrompt"]
        .iter()
        .find_map(|key| session[*key].as_str().filter(|text| !text.trim().is_empty()))
        .unwrap_or("New chat")
        .to_owned()
}

/// The list QML draws, from `listSessions`' answer: newest first, running chats marked.
fn chat_rows(listed: &Value) -> String {
    let mut rows: Vec<Value> = listed["sessions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|session| {
            json!({
                "id": session["id"],
                "title": chat_title(session),
                "updatedAt": session["updatedAt"],
                "running": session["turn"].as_str() == Some("running"),
            })
        })
        .collect();
    rows.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
    Value::Array(rows).to_string()
}

/// Connects with `saved` and keeps the link up: reads the chats each time it gets in, waits after a lost link, and
/// stops at a refusal as not paired (forgetting the key) or when a newer start, pairing or forget took over.
async fn stay_connected(qt: Qt, generation: Arc<AtomicU64>, mine: u64, saved: SavedServer) {
    let mut backoff = Backoff::default();
    let current = || generation.load(Ordering::SeqCst) == mine;
    while current() {
        let wait = backoff.next_wait();
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
        if !current() {
            return;
        }
        apply(&qt, &generation, mine, vec![Change::State("connecting")]);
        let connection = match Connection::open(&saved.origin, &saved.key, me()).await {
            Ok(connection) => connection,
            Err(Ended::Unpaired) => return unpaired(&qt, &generation, mine).await,
            Err(why) => {
                apply(&qt, &generation, mine, vec![Change::State("offline"), Change::Problem(why.to_string())]);
                continue;
            }
        };
        backoff.reset();
        apply(&qt, &generation, mine, vec![Change::State("connected"), Change::Problem(String::new())]);
        match read_chats(&connection).await {
            Ok((folder, chats)) => apply(&qt, &generation, mine, vec![Change::Chats { folder, chats }]),
            Err(words) => apply(&qt, &generation, mine, vec![Change::Problem(words)]),
        }
        // Until the link ends, or a newer start takes over (checked each second: it closes this one).
        let ended = loop {
            tokio::select! {
                why = connection.wait_ended() => break Some(why),
                () = tokio::time::sleep(std::time::Duration::from_secs(1)) => {
                    if !current() {
                        connection.close();
                        break None;
                    }
                }
            }
        };
        match ended {
            None => return,
            Some(Ended::Unpaired) => return unpaired(&qt, &generation, mine).await,
            Some(why) => {
                apply(&qt, &generation, mine, vec![Change::State("offline"), Change::Problem(why.to_string())])
            }
        }
    }
}

async fn read_chats(connection: &Connection) -> Result<(String, String), String> {
    let info = connection.call("A0.app", "serverInfo", json!({})).await.map_err(|e| e.to_string())?;
    let folder = info["launchFolder"].as_str().ok_or("The server named no folder.")?.to_owned();
    let listed = connection
        .call("A1.sessionFileStore", "listSessions", json!({ "folder": folder, "limit": 100 }))
        .await
        .map_err(|e| e.to_string())?;
    Ok((folder, chat_rows(&listed)))
}

async fn unpaired(qt: &Qt, generation: &Arc<AtomicU64>, mine: u64) {
    let _ = tokio::task::spawn_blocking(keystore::forget).await;
    apply(
        qt,
        generation,
        mine,
        vec![
            Change::State("unpaired"),
            Change::Server(String::new()),
            Change::Problem("The server no longer knows this computer: pair it again.".into()),
            Change::Chats { folder: String::new(), chats: "[]".into() },
        ],
    );
}

impl qobject::Session {
    /// A new generation: older work stops at its next step.
    fn take_over(self: Pin<&mut Self>) -> (Qt, Arc<AtomicU64>, u64) {
        let generation = Arc::clone(&self.rust().generation);
        let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
        (self.qt_thread(), generation, mine)
    }

    pub fn start(mut self: Pin<&mut Self>) {
        self.as_mut().set_state(QString::from("starting"));
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(async move {
            match tokio::task::spawn_blocking(keystore::load).await {
                Ok(Ok(Some(saved))) => {
                    apply(&qt, &generation, mine, vec![Change::Server(saved.origin.clone())]);
                    stay_connected(qt, generation, mine, saved).await;
                }
                Ok(Ok(None)) => apply(&qt, &generation, mine, vec![Change::State("unpaired")]),
                Ok(Err(error)) => apply(
                    &qt,
                    &generation,
                    mine,
                    vec![Change::State("unpaired"), Change::Problem(error.to_string())],
                ),
                Err(_) => apply(&qt, &generation, mine, vec![Change::State("unpaired")]),
            }
        });
    }

    pub fn pair_with_code(mut self: Pin<&mut Self>, address: &QString, code: &QString) {
        let Some(origin) = server_origin(&address.to_string()) else {
            self.as_mut().set_problem(QString::from("That is not a server address."));
            return;
        };
        let code = code.to_string();
        if code.trim().is_empty() {
            self.as_mut().set_problem(QString::from("Type the one-time code."));
            return;
        }
        self.as_mut().set_state(QString::from("pairing"));
        self.as_mut().set_problem(QString::default());
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(async move {
            let back = |words: String| vec![Change::State("unpaired"), Change::Problem(words)];
            let entered = Pairing::new(&origin).enter_code(&code, &device_name()).await;
            let key = match entered {
                Ok(CodeEntered::Paired { key: Some(key), .. }) => key,
                Ok(CodeEntered::Paired { key: None, .. }) | Err(PairingError::Unknown) => {
                    return apply(&qt, &generation, mine, back(PairingError::Unknown.to_string()));
                }
                Ok(CodeEntered::Wrong { tries_left }) => {
                    let words = format!("That code is not right ({tries_left} tries left).");
                    return apply(&qt, &generation, mine, back(words));
                }
                Ok(CodeEntered::Expired) => {
                    let words = "That code no longer works: make a new one with omp-app pair, or in Settings → Devices.";
                    return apply(&qt, &generation, mine, back(words.into()));
                }
                Err(error) => return apply(&qt, &generation, mine, back(error.to_string())),
            };
            let saved = SavedServer { origin, key };
            let keep = saved.clone();
            match tokio::task::spawn_blocking(move || keystore::save(&keep)).await {
                Ok(Ok(())) => {}
                Ok(Err(error)) => return apply(&qt, &generation, mine, back(error.to_string())),
                Err(_) => return apply(&qt, &generation, mine, back("The keyring could not be used.".into())),
            }
            apply(&qt, &generation, mine, vec![Change::Server(saved.origin.clone())]);
            stay_connected(qt, generation, mine, saved).await;
        });
    }

    pub fn forget(mut self: Pin<&mut Self>) {
        let (qt, generation, mine) = self.as_mut().take_over();
        runtime().spawn(async move {
            let result = tokio::task::spawn_blocking(keystore::forget).await;
            let mut changes = vec![
                Change::State("unpaired"),
                Change::Server(String::new()),
                Change::Chats { folder: String::new(), chats: "[]".into() },
            ];
            if let Ok(Err(error)) = result {
                changes.push(Change::Problem(error.to_string()));
            }
            apply(&qt, &generation, mine, changes);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_fall_back_to_the_first_message_then_new_chat() {
        assert_eq!(chat_title(&json!({"displayTitle": "Fix it", "title": "🔧 Fix it"})), "Fix it");
        assert_eq!(chat_title(&json!({"displayTitle": null, "title": null, "firstPrompt": "why"})), "why");
        assert_eq!(chat_title(&json!({"displayTitle": "  ", "title": null, "firstPrompt": null})), "New chat");
    }

    #[test]
    fn rows_are_newest_first_with_running_marked() {
        let listed = json!({"sessions": [
            {"id": "a", "title": "old", "updatedAt": "2026-12-01T00:00:00Z", "turn": "idle"},
            {"id": "b", "title": "new", "updatedAt": "2026-12-03T00:00:00Z", "turn": "running"},
        ]});
        let rows: Value = serde_json::from_str(&chat_rows(&listed)).unwrap();
        assert_eq!(rows[0]["id"], "b");
        assert_eq!(rows[0]["running"], true);
        assert_eq!(rows[1]["running"], false);
    }
}
