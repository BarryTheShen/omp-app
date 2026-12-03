//! The app's link to its server for QML: whether it is paired, connected or offline, the server's address, what went
//! wrong, the launch folder's chats, and the chat open in the window: its rows as the transcript list draws them, and
//! whether omp works in it. The work runs on a Tokio runtime (`omp_core`); each result is handed to the Qt thread
//! (`cxx_qt::Threading`), where the properties change and QML redraws.
//!
//! - At start the server and key are read from the keyring: with one the app connects, without one it shows pairing.
//! - A lost link is tried again after `Backoff`'s wait; a refusal as not paired (the pairing was ended on another
//!   device) forgets the key and shows pairing with the reason. The chat open in the window is followed again once
//!   the link is back.
//! - Pairing with a one-time code keeps the key in the keyring, then connects.
//! - A chat is followed by its events (`omp_core::follow`); its rows go to QML at most every 50 ms while a reply
//!   streams. A turn's end reads the file again, so its messages carry omp's ids.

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
        /// The launch folder's chats as JSON (`[{id, title, updatedAt, running, sessionFile}]`), newest first.
        #[qproperty(QString, chats)]
        /// The server's launch folder.
        #[qproperty(QString, folder)]
        /// The chat open in the window; empty for none (a new chat starts with the first message).
        #[qproperty(QString, chat_id, cxx_name = "chatId")]
        /// The open chat's rows as the transcript list draws them (JSON, `omp_core::view`).
        #[qproperty(QString, transcript)]
        /// "none", "opening", "open" or "failed".
        #[qproperty(QString, chat_state, cxx_name = "chatState")]
        /// What went wrong with the open chat (opening it, sending), in words for the person.
        #[qproperty(QString, chat_problem, cxx_name = "chatProblem")]
        /// omp works in the open chat.
        #[qproperty(bool, working)]
        /// The open chat's file holds messages older than those shown.
        #[qproperty(bool, has_older, cxx_name = "hasOlder")]
        /// Older messages are being read.
        #[qproperty(bool, loading_older, cxx_name = "loadingOlder")]
        /// What the person can do about a chat that could not open: "reopen", "new-chat", or empty.
        #[qproperty(QString, chat_action, cxx_name = "chatAction")]
        /// What omp waits on in the open chat, oldest first, as the card draws it (JSON, `omp_core::asks`).
        #[qproperty(QString, asks)]
        /// The open chat's model (JSON `{provider, id, name}`), empty before omp names it.
        #[qproperty(QString, model)]
        /// The open chat's thinking level ("off", "low", …), empty when the model has none.
        #[qproperty(QString, thinking)]
        /// The model menu (JSON: `sections`, `hidden`, each model with `key`, `starred`, `hidden`), empty while read.
        #[qproperty(QString, model_menu, cxx_name = "modelMenu")]
        /// The thinking levels omp offers for the chat's model (JSON list), empty while read.
        #[qproperty(QString, levels)]
        /// The live model's role (`slow`, `default`, …), empty when it is none of omp's roles.
        #[qproperty(QString, role)]
        /// The roles omp switches between, each with its model and level (JSON list of `RoleModel`).
        #[qproperty(QString, roles)]
        /// omp's plan mode in the chat (JSON `{enabled, available}`), empty before it is read.
        #[qproperty(QString, plan)]
        /// Workbench's list (`WorkThreadList` JSON), empty until read.
        #[qproperty(QString, threads)]
        /// The Workbench thread shown (JSON `{summary, entries}`), empty while it is read or none is shown.
        #[qproperty(QString, thread)]
        /// Why Workbench's list could not be read, empty when it was.
        #[qproperty(QString, threads_problem, cxx_name = "threadsProblem")]
        /// The search by meaning for the chat list's words (JSON `{query, kind, matches | message}`, `kind` one of
        /// `searching`, `off`, `found`, `failed`), empty while nothing is searched.
        #[qproperty(QString, meaning)]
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

        /// Opens a chat of the list in the window (its file, when known, is read while the open runs).
        #[qinvokable]
        #[cxx_name = "openChat"]
        fn open_chat(self: Pin<&mut Session>, id: &QString, session_file: &QString);

        /// Shows an empty chat: the next message starts a new one in the launch folder.
        #[qinvokable]
        #[cxx_name = "newChat"]
        fn new_chat(self: Pin<&mut Session>);

        /// Sends a message to the open chat (a new chat when none is open); it steers the reply while omp works.
        #[qinvokable]
        fn send(self: Pin<&mut Session>, text: &QString);

        /// Reads the open chat's next older messages in front of those shown (the list asks near its top).
        #[qinvokable]
        #[cxx_name = "loadOlder"]
        fn load_older(self: Pin<&mut Session>);

        /// Opens again the chat that could not open (its Try again).
        #[qinvokable]
        fn reopen(self: Pin<&mut Session>);

        /// Answers the dialog `id` with `answer` (its JSON, in the dialog's shape).
        #[qinvokable]
        fn answer(self: Pin<&mut Session>, id: &QString, answer: &QString);

        /// Stops omp's reply as its Escape does; the messages still queued come back to the box (`restored`), with
        /// `current`, what the box holds.
        #[qinvokable]
        fn stop(self: Pin<&mut Session>, current: &QString);

        /// What the message box holds after Stop gave back the messages still queued.
        #[qsignal]
        fn restored(self: Pin<&mut Session>, text: QString);

        /// Edits one of your messages (its entry id): omp goes on from before it, and its text comes back to the box
        /// (`restored`), with `current`, what the box holds.
        #[qinvokable]
        fn edit(self: Pin<&mut Session>, entry_id: &QString, current: &QString);

        /// Reads omp's models, its recent ones and the menu's stars and hidden models for the model menu.
        #[qinvokable]
        #[cxx_name = "openModelMenu"]
        fn open_model_menu(self: Pin<&mut Session>);

        /// Shows the models whose name or `provider/id` has every word of `query`.
        #[qinvokable]
        #[cxx_name = "findModels"]
        fn find_models(self: Pin<&mut Session>, query: &QString);

        /// Switches the open chat to a model.
        #[qinvokable]
        #[cxx_name = "chooseModel"]
        fn choose_model(self: Pin<&mut Session>, provider: &QString, id: &QString);

        /// Stars or unstars a model (`provider/id`), on the server for every device.
        #[qinvokable]
        #[cxx_name = "starModel"]
        fn star_model(self: Pin<&mut Session>, key: &QString);

        /// Hides or shows a model in the menu, on the server for every device.
        #[qinvokable]
        #[cxx_name = "hideModel"]
        fn hide_model(self: Pin<&mut Session>, key: &QString);

        /// Reads the thinking levels omp offers for the chat's model.
        #[qinvokable]
        #[cxx_name = "readThinkingLevels"]
        fn read_thinking_levels(self: Pin<&mut Session>);

        /// Sets the chat's thinking level.
        #[qinvokable]
        #[cxx_name = "chooseThinking"]
        fn choose_thinking(self: Pin<&mut Session>, level: &QString);

        /// Switches the chat to a role's model and level (the role as `roles` lists it, JSON).
        #[qinvokable]
        #[cxx_name = "chooseRole"]
        fn choose_role(self: Pin<&mut Session>, role: &QString);

        /// Turns omp's plan mode on or off.
        #[qinvokable]
        #[cxx_name = "setPlanMode"]
        fn set_plan_mode(self: Pin<&mut Session>, enabled: bool);

        /// Shows one Workbench thread (`thread` holds it once read, then keeps it current); an empty id shows none.
        #[qinvokable]
        #[cxx_name = "showThread"]
        fn show_thread(self: Pin<&mut Session>, id: &QString);

        /// The person's side of Workbench (`A0.threads`): `method` with `args` (JSON). The result comes back as
        /// `threadsAnswered` with `tag`, a refusal as `threadsFailed`; a thread it changed shows at once.
        #[qinvokable]
        #[cxx_name = "threadsCall"]
        fn threads_call(self: Pin<&mut Session>, tag: &QString, method: &QString, args: &QString);

        /// A Workbench call's result (JSON), with the tag it was asked with.
        #[qsignal]
        #[cxx_name = "threadsAnswered"]
        fn threads_answered(self: Pin<&mut Session>, tag: QString, result: QString);

        /// A Workbench call the server refused, with the tag it was asked with and the reason in words.
        #[qsignal]
        #[cxx_name = "threadsFailed"]
        fn threads_failed(self: Pin<&mut Session>, tag: QString, words: QString);

        /// The chats closest in meaning to `query` (`A0.chatSearch`), into `meaning`; an empty query clears it.
        #[qinvokable]
        #[cxx_name = "searchByMeaning"]
        fn search_by_meaning(self: Pin<&mut Session>, query: &QString);
    }

    impl cxx_qt::Threading for Session {}
}

use crate::runtime::runtime;
use core::pin::Pin;
use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::QString;
use omp_core::asks::{restored_text, Asks};
use omp_core::backoff::Backoff;
use omp_core::chat::ChatState;
use omp_core::client::{Connection, Ended};
use omp_core::follow::{self, Followed, Leaf};
use omp_core::models::{self, apply_preference_change, menu_sections, ChatModel, Preferences};
use omp_core::keystore::{self, SavedServer};
use omp_core::origin::server_origin;
use omp_core::pairing::{CodeEntered, Pairing, PairingError};
use omp_core::protocol::ClientInfo;
use omp_core::rows::transcript;
use omp_core::open_failure::{open_failure_action, open_failure_text};
use omp_core::view::{call_results, view_row};
use omp_core::threads;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// How often a streaming reply's rows go to the window at most.
const PUBLISH_EVERY: Duration = Duration::from_millis(50);

/// The chat followed now.
struct OpenChat {
    thread_id: String,
    session_file: Option<String>,
    working: Arc<AtomicBool>,
    task: tokio::task::AbortHandle,
    /// What the window asks of the chat's task.
    commands: tokio::sync::mpsc::UnboundedSender<Command>,
}

/// What the window asks of the chat's task.
enum Command {
    /// The next older window of the file.
    Older,
    /// A dialog was answered here: its card goes.
    Answered(String),
    /// Edit one of your messages; `current` is what the message box holds.
    Edit { entry_id: String, current: String },
    /// A message typed while a new chat was opening: sent once it is open.
    Send(String),
}

#[derive(Default)]
struct Shared {
    connection: Mutex<Option<Arc<Connection>>>,
    chat: Mutex<Option<OpenChat>>,
    folder: Mutex<String>,
    menu: Mutex<MenuData>,
    workbench: Mutex<WorkbenchData>,
}

/// Workbench as the window shows it: the list, and the thread shown with its id.
#[derive(Default)]
struct WorkbenchData {
    list: Option<Value>,
    shown_id: String,
    shown: Option<Value>,
}

/// What the model menu is made from: omp's models and recent ones, the stars and hidden models, the search.
#[derive(Default)]
struct MenuData {
    models: Vec<ChatModel>,
    recent: Vec<String>,
    preferences: Preferences,
    query: String,
}

/// The model menu as QML draws it.
fn menu_json(data: &MenuData) -> String {
    let (sections, hidden) =
        menu_sections(&data.models, &data.recent, &data.preferences.favorites, &data.preferences.hidden, &data.query);
    let mark = |model: &ChatModel| {
        let key = model.key();
        json!({
            "provider": model.provider, "id": model.id, "name": model.name,
            "starred": data.preferences.favorites.contains(&key), "hidden": data.preferences.hidden.contains(&key),
            "key": key,
        })
    };
    let sections: Vec<Value> = sections
        .iter()
        .map(|section| json!({ "key": section.key, "heading": section.heading, "models": section.models.iter().map(mark).collect::<Vec<_>>() }))
        .collect();
    json!({ "sections": sections, "hidden": hidden.iter().map(mark).collect::<Vec<_>>(), "searching": !data.query.trim().is_empty() })
        .to_string()
}

impl Shared {
    fn connection(&self) -> Option<Arc<Connection>> {
        self.connection.lock().unwrap().clone()
    }
}

#[derive(Default)]
pub struct SessionRust {
    state: QString,
    server: QString,
    problem: QString,
    chats: QString,
    folder: QString,
    chat_id: QString,
    transcript: QString,
    chat_state: QString,
    chat_problem: QString,
    working: bool,
    has_older: bool,
    loading_older: bool,
    chat_action: QString,
    asks: QString,
    model: QString,
    thinking: QString,
    model_menu: QString,
    levels: QString,
    role: QString,
    roles: QString,
    plan: QString,
    threads: QString,
    thread: QString,
    threads_problem: QString,
    meaning: QString,
    /// Each start, pairing or forget takes a new number; work of an older one stops at its next step.
    generation: Arc<AtomicU64>,
    /// Each chat opened takes a new number: an older chat's late rows are dropped.
    chat_generation: Arc<AtomicU64>,
    shared: Arc<Shared>,
}

type Qt = cxx_qt::CxxQtThread<qobject::Session>;

/// One change for the Qt thread to make.
enum Change {
    State(&'static str),
    Server(String),
    Problem(String),
    Chats { folder: String, chats: String },
    /// Workbench's list (JSON), the thread shown (JSON), or why the list could not be read.
    Threads(String),
    Thread(String),
    ThreadsProblem(String),
    /// A Workbench call's result or refusal, with its tag.
    ThreadsAnswered(String, String),
    ThreadsFailed(String, String),
    /// The search by meaning (JSON), empty for none.
    Meaning(String),
}

/// One change to the open chat's properties.
enum ChatChange {
    Id(String),
    State(&'static str),
    Problem(String),
    Rows(String),
    Working(bool),
    HasOlder(bool),
    LoadingOlder(bool),
    Action(&'static str),
    Asks(String),
    /// The chat's model (JSON) and thinking level, from omp's state.
    Model(String, String),
    /// The live model's role and the roles (JSON), from `get_role_models`.
    Roles(String, String),
    /// Plan mode (JSON).
    Plan(String),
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
                Change::Threads(list) => session.as_mut().set_threads(QString::from(list.as_str())),
                Change::Thread(shown) => session.as_mut().set_thread(QString::from(shown.as_str())),
                Change::ThreadsProblem(words) => session.as_mut().set_threads_problem(QString::from(words.as_str())),
                Change::ThreadsAnswered(tag, result) => {
                    session.as_mut().threads_answered(QString::from(tag.as_str()), QString::from(result.as_str()))
                }
                Change::ThreadsFailed(tag, words) => {
                    session.as_mut().threads_failed(QString::from(tag.as_str()), QString::from(words.as_str()))
                }
                Change::Meaning(found) => session.as_mut().set_meaning(QString::from(found.as_str())),
            }
        }
    });
}

fn apply_chat(qt: &Qt, generation: &Arc<AtomicU64>, mine: u64, changes: Vec<ChatChange>) {
    let current = Arc::clone(generation);
    let _ = qt.queue(move |mut session: Pin<&mut qobject::Session>| {
        if current.load(Ordering::SeqCst) != mine {
            return;
        }
        for change in changes {
            match change {
                ChatChange::Id(id) => session.as_mut().set_chat_id(QString::from(id.as_str())),
                ChatChange::State(state) => session.as_mut().set_chat_state(QString::from(state)),
                ChatChange::Problem(words) => session.as_mut().set_chat_problem(QString::from(words.as_str())),
                ChatChange::Rows(rows) => session.as_mut().set_transcript(QString::from(rows.as_str())),
                ChatChange::Working(working) => session.as_mut().set_working(working),
                ChatChange::HasOlder(has) => session.as_mut().set_has_older(has),
                ChatChange::LoadingOlder(loading) => session.as_mut().set_loading_older(loading),
                ChatChange::Action(action) => session.as_mut().set_chat_action(QString::from(action)),
                ChatChange::Asks(asks) => session.as_mut().set_asks(QString::from(asks.as_str())),
                ChatChange::Model(model, thinking) => {
                    session.as_mut().set_model(QString::from(model.as_str()));
                    session.as_mut().set_thinking(QString::from(thinking.as_str()));
                }
                ChatChange::Roles(role, roles) => {
                    session.as_mut().set_role(QString::from(role.as_str()));
                    session.as_mut().set_roles(QString::from(roles.as_str()));
                }
                ChatChange::Plan(plan) => session.as_mut().set_plan(QString::from(plan.as_str())),
            }
        }
    });
}

fn me() -> ClientInfo {
    ClientInfo { name: "@omp-app/desktop".into(), version: env!("CARGO_PKG_VERSION").into() }
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_millis() as i64)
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
                "sessionFile": session["sessionFile"],
            })
        })
        .collect();
    rows.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
    Value::Array(rows).to_string()
}

/// The open chat's rows as the list draws them.
fn rows_json(state: &ChatState, keys: &mut HashMap<String, String>) -> String {
    let snapshot = state.snapshot();
    let running: Vec<&str> = snapshot.active_tools.iter().map(|tool| tool.id.as_str()).collect();
    let results = call_results(&snapshot.entries, &running);
    // What the web app's transcript does not draw (a tool's result, a message omp keeps from view) comes back null.
    let rows: Vec<Value> =
        transcript(&snapshot, keys).iter().map(|row| view_row(row, &results)).filter(|row| !row.is_null()).collect();
    Value::Array(rows).to_string()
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

/// Connects with `saved` and keeps the link up: reads the chats each time it gets in (and follows the open chat
/// again), waits after a lost link, and stops at a refusal as not paired (forgetting the key) or when a newer start,
/// pairing or forget took over.
async fn stay_connected(qt: Qt, shared: Arc<Shared>, chats: Arc<AtomicU64>, generation: Arc<AtomicU64>, mine: u64, saved: SavedServer) {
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
            Ok(connection) => Arc::new(connection),
            Err(Ended::Unpaired) => return unpaired(&qt, &shared, &generation, mine).await,
            Err(why) => {
                apply(&qt, &generation, mine, vec![Change::State("offline"), Change::Problem(why.to_string())]);
                continue;
            }
        };
        backoff.reset();
        *shared.connection.lock().unwrap() = Some(Arc::clone(&connection));
        apply(&qt, &generation, mine, vec![Change::State("connected"), Change::Problem(String::new())]);
        runtime().spawn(follow_threads(qt.clone(), Arc::clone(&shared), Arc::clone(&generation), mine, Arc::clone(&connection)));
        match read_chats(&connection).await {
            Ok((folder, list)) => {
                *shared.folder.lock().unwrap() = folder.clone();
                apply(&qt, &generation, mine, vec![Change::Chats { folder, chats: list }]);
            }
            Err(words) => apply(&qt, &generation, mine, vec![Change::Problem(words)]),
        }
        // The chat open in the window is followed again over the new link.
        let reopen = shared.chat.lock().unwrap().as_ref().map(|chat| (chat.thread_id.clone(), chat.session_file.clone()));
        if let Some((thread_id, session_file)) = reopen {
            follow_chat(qt.clone(), Arc::clone(&shared), Arc::clone(&chats), Some((thread_id, session_file)), None);
        }
        // Until the link ends, or a newer start takes over (checked each second: it closes this one).
        let ended = loop {
            tokio::select! {
                why = connection.wait_ended() => break Some(why),
                () = tokio::time::sleep(Duration::from_secs(1)) => {
                    if !current() {
                        connection.close();
                        break None;
                    }
                }
            }
        };
        *shared.connection.lock().unwrap() = None;
        match ended {
            None => return,
            Some(Ended::Unpaired) => return unpaired(&qt, &shared, &generation, mine).await,
            Some(why) => {
                apply(&qt, &generation, mine, vec![Change::State("offline"), Change::Problem(why.to_string())])
            }
        }
    }
}

async fn unpaired(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64) {
    *shared.connection.lock().unwrap() = None;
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
            Change::Threads(String::new()),
            Change::Thread(String::new()),
        ],
    );
}

/// Follows a chat in the window: `existing` names one of the list (its id and file), else a new chat starts in the
/// launch folder, with `first` as its first message. Any chat followed before is let go.
fn follow_chat(
    qt: Qt,
    shared: Arc<Shared>,
    chats: Arc<AtomicU64>,
    existing: Option<(String, Option<String>)>,
    first: Option<String>,
) {
    let mine = chats.fetch_add(1, Ordering::SeqCst) + 1;
    let working = Arc::new(AtomicBool::new(false));
    let task_working = Arc::clone(&working);
    let task_shared = Arc::clone(&shared);
    let task_qt = qt.clone();
    let task_chats = Arc::clone(&chats);
    let (commands, mut asked) = tokio::sync::mpsc::unbounded_channel::<Command>();
    let previous = shared.chat.lock().unwrap().take();
    // What the window holds while the open runs: the chat named, or none yet for a new one.
    let (thread_id, session_file) = existing.clone().unwrap_or_default();
    let handle = runtime().spawn(async move {
        let (qt, shared, chats, working) = (task_qt, task_shared, task_chats, task_working);
        if let (Some(previous), Some(connection)) = (previous, shared.connection()) {
            previous.task.abort();
            follow::close(&connection, &previous.thread_id).await;
        }
        let Some(connection) = shared.connection() else {
            apply_chat(&qt, &chats, mine, vec![ChatChange::State("failed"), ChatChange::Problem("Not connected.".into())]);
            return;
        };
        apply_chat(
            &qt,
            &chats,
            mine,
            vec![ChatChange::State("opening"), ChatChange::Problem(String::new()), ChatChange::Action("")],
        );
        let mut state = ChatState::new(now);
        let opened = match &existing {
            Some((id, file)) => follow::open(&connection, id, file.as_deref(), &mut state).await,
            None => {
                let folder = shared.folder.lock().unwrap().clone();
                follow::open_new(&connection, &folder).await
            }
        };
        let Followed { thread_id, session_file, mut events } = match opened {
            Ok(followed) => followed,
            Err(error) => {
                // As the web app: the file's messages, then why it could not open and what to do about it.
                let mut keys = HashMap::new();
                apply_chat(
                    &qt,
                    &chats,
                    mine,
                    vec![
                        ChatChange::Rows(rows_json(&state, &mut keys)),
                        ChatChange::State("failed"),
                        ChatChange::Problem(open_failure_text(&error)),
                        ChatChange::Action(open_failure_action(&error).as_str()),
                    ],
                );
                return;
            }
        };
        if let Some(chat) = shared.chat.lock().unwrap().as_mut() {
            chat.thread_id = thread_id.clone();
            chat.session_file = session_file.clone();
        }
        // What the stream holds already is the server's replay of the chat: its rows show, but its dialogs may have been
        // answered since; those still open come from the server's list, read now that the events are followed.
        let mut asks = Asks::default();
        while let Ok(event) = events.try_recv() {
            state.apply(&event.payload);
            asks.apply(&event.payload, false);
        }
        if let Ok(listed) = follow::open_requests(&connection, &thread_id).await {
            asks.restore(&listed);
        }
        // omp's state: where it continues (an Edit made before the open moved it back from the file's end), and the
        // chat's model and thinking level for the message box.
        let omp_state = models::chat_state(&connection, &thread_id).await.unwrap_or(Value::Null);
        let mut leaf = follow::leaf_of_state(&omp_state);
        let (roles, plan) =
            tokio::join!(models::role_models(&connection, &thread_id), models::plan_mode(&connection, &thread_id));
        apply_chat(
            &qt,
            &chats,
            mine,
            vec![model_change(&omp_state), roles_change(roles.ok().flatten()), plan_change(plan.ok())],
        );
        if let (false, Some(file)) = (leaf == Leaf::End, &session_file) {
            if let Ok((entries, has_older)) = follow::read_newest(&connection, file, &leaf).await {
                state.set_window(entries, has_older, false);
            }
        }
        let mut keys = HashMap::new();
        apply_chat(
            &qt,
            &chats,
            mine,
            vec![
                ChatChange::Id(thread_id.clone()),
                ChatChange::State("open"),
                ChatChange::Rows(rows_json(&state, &mut keys)),
                ChatChange::HasOlder(state.has_older()),
                ChatChange::Asks(asks.view().to_string()),
            ],
        );
        if let Some(text) = first {
            if let Err(error) = follow::send(&connection, &thread_id, &text, false).await {
                apply_chat(&qt, &chats, mine, vec![ChatChange::Problem(format!("Not sent: {error}"))]);
            }
        }
        let mut file = session_file;
        let mut dirty = false;
        let mut commands_open = true;
        let mut tick = tokio::time::interval(PUBLISH_EVERY);
        loop {
            tokio::select! {
                event = events.recv() => {
                    let Some(event) = event else { break };
                    state.apply(&event.payload);
                    asks.apply(&event.payload, true);
                    dirty = true;
                    if models::changes_model(&event.payload) {
                        let (now, roles) = tokio::join!(
                            models::chat_state(&connection, &thread_id),
                            models::role_models(&connection, &thread_id)
                        );
                        let mut changes = vec![roles_change(roles.ok().flatten())];
                        if let Ok(now) = now {
                            changes.push(model_change(&now));
                        }
                        apply_chat(&qt, &chats, mine, changes);
                    }
                    if models::changes_plan(&event.payload) {
                        let plan = models::plan_mode(&connection, &thread_id).await;
                        apply_chat(&qt, &chats, mine, vec![plan_change(plan.ok())]);
                    }
                    // An Edit in any window moved where omp continues: the window is read from there. A new turn is
                    // written on at the file's end.
                    if let Some(next) = follow::leaf_change(&event.payload) {
                        let moved = next != leaf;
                        leaf = next;
                        if let (true, true, Some(file)) = (moved, event.payload["event"]["type"] == "leaf_changed", &file) {
                            if let Ok((entries, has_older)) = follow::read_newest(&connection, file, &leaf).await {
                                state.set_window(entries, has_older, leaf == Leaf::End);
                            }
                        }
                    }
                    if follow::ends_turn(&event.payload) {
                        // A new chat's file is written with omp's first reply: the server names it now.
                        if file.is_none() {
                            file = connection
                                .call("A0.chatSession", "open", json!({ "threadId": thread_id }))
                                .await
                                .ok()
                                .and_then(|opened| opened["sessionFile"].as_str().map(str::to_owned));
                        }
                        if let Some(file) = &file {
                            if let Ok((entries, has_older)) = follow::read_newest(&connection, file, &leaf).await {
                                state.set_window(entries, has_older, leaf == Leaf::End);
                            }
                        }
                        if let Ok((folder, list)) = read_chats(&connection).await {
                            let _ = qt.queue(move |mut session: Pin<&mut qobject::Session>| {
                                session.as_mut().set_folder(QString::from(folder.as_str()));
                                session.as_mut().set_chats(QString::from(list.as_str()));
                            });
                        }
                    }
                }
                command = asked.recv(), if commands_open => {
                    let command = match command {
                        Some(command) => command,
                        // The window's chat changed (its sender went with it): no more commands come.
                        None => {
                            commands_open = false;
                            continue;
                        }
                    };
                    match command {
                        // A message typed while a new chat was opening.
                        Command::Send(text) => {
                            if let Err(error) = follow::send(&connection, &thread_id, &text, state.snapshot().working).await {
                                apply_chat(&qt, &chats, mine, vec![ChatChange::Problem(format!("Not sent: {error}"))]);
                            }
                            continue;
                        }
                        Command::Answered(id) => {
                            dirty |= asks.remove(&id);
                            continue;
                        }
                        Command::Edit { entry_id, current } => {
                            match follow::rewind(&connection, &thread_id, &entry_id).await {
                                Ok(Some((text, next))) => {
                                    leaf = next;
                                    if let Some(file) = &file {
                                        if let Ok((entries, has_older)) = follow::read_newest(&connection, file, &leaf).await {
                                            state.set_window(entries, has_older, false);
                                            dirty = true;
                                        }
                                    }
                                    let text = restored_text(&[json!({ "text": text })], &current);
                                    let still = Arc::clone(&chats);
                                    let _ = qt.queue(move |session: Pin<&mut qobject::Session>| {
                                        if still.load(Ordering::SeqCst) == mine {
                                            session.restored(QString::from(text.as_str()));
                                        }
                                    });
                                }
                                // omp turned it down: the box stays as it was.
                                Ok(None) => {
                                    let still = Arc::clone(&chats);
                                    let _ = qt.queue(move |session: Pin<&mut qobject::Session>| {
                                        if still.load(Ordering::SeqCst) == mine {
                                            session.restored(QString::from(current.as_str()));
                                        }
                                    });
                                }
                                Err(error) => apply_chat(
                                    &qt,
                                    &chats,
                                    mine,
                                    vec![ChatChange::Problem(format!("Could not edit that message: {error}"))],
                                ),
                            }
                            continue;
                        }
                        Command::Older => {}
                    }
                    let Some(file) = &file else { continue };
                    let Some(oldest) = state.oldest_id().map(str::to_owned) else { continue };
                    if !state.has_older() {
                        continue;
                    }
                    apply_chat(&qt, &chats, mine, vec![ChatChange::LoadingOlder(true)]);
                    match follow::read_window(&connection, file, Some(&oldest)).await {
                        Ok((entries, has_older)) => {
                            state.prepend_window(entries, has_older);
                            dirty = true;
                            apply_chat(&qt, &chats, mine, vec![ChatChange::LoadingOlder(false)]);
                        }
                        Err(error) => apply_chat(
                            &qt,
                            &chats,
                            mine,
                            vec![ChatChange::LoadingOlder(false), ChatChange::Problem(format!("Older messages: {error}"))],
                        ),
                    }
                }
                _ = tick.tick() => {
                    if dirty {
                        dirty = false;
                        let busy = state.snapshot().working;
                        working.store(busy, Ordering::SeqCst);
                        apply_chat(
                            &qt,
                            &chats,
                            mine,
                            vec![
                                ChatChange::Rows(rows_json(&state, &mut keys)),
                                ChatChange::Working(busy),
                                ChatChange::HasOlder(state.has_older()),
                                ChatChange::Asks(asks.view().to_string()),
                            ],
                        );
                    }
                }
            }
        }
        // The link ended: the chat is followed again once it is back (`stay_connected`).
        apply_chat(&qt, &chats, mine, vec![ChatChange::Working(false)]);
    });
    *shared.chat.lock().unwrap() = Some(OpenChat { thread_id, session_file, working, task: handle.abort_handle(), commands });
}

impl qobject::Session {
    /// A new generation: older work stops at its next step.
    fn take_over(self: Pin<&mut Self>) -> (Qt, Arc<AtomicU64>, u64) {
        let generation = Arc::clone(&self.rust().generation);
        let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
        (self.qt_thread(), generation, mine)
    }

    fn handles(&self) -> (Arc<Shared>, Arc<AtomicU64>) {
        (Arc::clone(&self.rust().shared), Arc::clone(&self.rust().chat_generation))
    }

    pub fn start(mut self: Pin<&mut Self>) {
        self.as_mut().set_state(QString::from("starting"));
        self.as_mut().set_chat_state(QString::from("none"));
        self.as_mut().set_transcript(QString::from("[]"));
        let (shared, chats) = self.handles();
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(async move {
            match tokio::task::spawn_blocking(keystore::load).await {
                Ok(Ok(Some(saved))) => {
                    apply(&qt, &generation, mine, vec![Change::Server(saved.origin.clone())]);
                    stay_connected(qt, shared, chats, generation, mine, saved).await;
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
        let (shared, chats) = self.handles();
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
            stay_connected(qt, shared, chats, generation, mine, saved).await;
        });
    }

    pub fn forget(mut self: Pin<&mut Self>) {
        let (shared, _) = self.handles();
        if let Some(chat) = shared.chat.lock().unwrap().take() {
            chat.task.abort();
        }
        self.as_mut().set_chat_id(QString::default());
        self.as_mut().set_transcript(QString::from("[]"));
        self.as_mut().set_chat_state(QString::from("none"));
        let (qt, generation, mine) = self.as_mut().take_over();
        runtime().spawn(async move {
            let result = tokio::task::spawn_blocking(keystore::forget).await;
            let mut changes = vec![
                Change::State("unpaired"),
                Change::Server(String::new()),
                Change::Chats { folder: String::new(), chats: "[]".into() },
                Change::Threads(String::new()),
                Change::Thread(String::new()),
            ];
            if let Ok(Err(error)) = result {
                changes.push(Change::Problem(error.to_string()));
            }
            apply(&qt, &generation, mine, changes);
        });
    }

    pub fn open_chat(mut self: Pin<&mut Self>, id: &QString, session_file: &QString) {
        let id = id.to_string();
        if id.is_empty() {
            return;
        }
        let file = session_file.to_string();
        self.as_mut().set_chat_id(QString::from(id.as_str()));
        self.as_mut().set_transcript(QString::from("[]"));
        self.as_mut().set_working(false);
        self.as_mut().set_has_older(false);
        self.as_mut().set_loading_older(false);
        self.as_mut().set_asks(QString::from("[]"));
        self.as_mut().clear_controls();
        let (shared, chats) = self.handles();
        follow_chat(self.qt_thread(), shared, chats, Some((id, (!file.is_empty()).then_some(file))), None);
    }

    pub fn reopen(self: Pin<&mut Self>) {
        let open = self.rust().shared.chat.lock().unwrap().as_ref().map(|chat| (chat.thread_id.clone(), chat.session_file.clone()));
        if let Some((id, file)) = open {
            self.open_chat(&QString::from(id.as_str()), &QString::from(file.unwrap_or_default().as_str()));
        }
    }

    /// A new chat, open at once as the web app's New chat is (omp starts, so its model can be picked before the first
    /// message), in the launch folder.
    pub fn new_chat(mut self: Pin<&mut Self>) {
        let (shared, chats) = self.handles();
        self.as_mut().set_chat_id(QString::default());
        self.as_mut().set_transcript(QString::from("[]"));
        self.as_mut().set_chat_state(QString::from("none"));
        self.as_mut().set_chat_problem(QString::default());
        self.as_mut().set_working(false);
        self.as_mut().set_has_older(false);
        self.as_mut().set_loading_older(false);
        self.as_mut().set_asks(QString::from("[]"));
        self.as_mut().clear_controls();
        follow_chat(self.qt_thread(), shared, chats, None, None);
    }

    /// The message box's controls before the next chat names its model, role and plan mode.
    fn clear_controls(mut self: Pin<&mut Self>) {
        self.as_mut().set_model(QString::default());
        self.as_mut().set_thinking(QString::default());
        self.as_mut().set_role(QString::default());
        self.as_mut().set_roles(QString::from("[]"));
        self.as_mut().set_plan(QString::default());
    }

    pub fn send(mut self: Pin<&mut Self>, text: &QString) {
        let text = text.to_string();
        if text.trim().is_empty() {
            return;
        }
        let (shared, chats) = self.handles();
        let open = shared.chat.lock().unwrap().as_ref().map(|chat| {
            (chat.thread_id.clone(), chat.working.load(Ordering::SeqCst), chat.commands.clone())
        });
        match open {
            Some((thread_id, working, _)) if !thread_id.is_empty() => {
                let qt = self.qt_thread();
                let mine = chats.load(Ordering::SeqCst);
                runtime().spawn(async move {
                    let Some(connection) = shared.connection() else {
                        return apply_chat(&qt, &chats, mine, vec![ChatChange::Problem("Not sent: not connected.".into())]);
                    };
                    if let Err(error) = follow::send(&connection, &thread_id, &text, working).await {
                        apply_chat(&qt, &chats, mine, vec![ChatChange::Problem(format!("Not sent: {error}"))]);
                    }
                });
            }
            // A new chat still opening: the message goes once it is open.
            Some((_, _, commands)) => {
                self.as_mut().set_chat_problem(QString::default());
                let _ = commands.send(Command::Send(text));
            }
            None => {
                self.as_mut().set_chat_problem(QString::default());
                follow_chat(self.qt_thread(), shared, chats, None, Some(text));
            }
        }
    }

    pub fn load_older(self: Pin<&mut Self>) {
        if self.rust().loading_older || !self.rust().has_older {
            return;
        }
        if let Some(chat) = self.rust().shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(Command::Older);
        }
    }

    pub fn answer(self: Pin<&mut Self>, id: &QString, answer: &QString) {
        let id = id.to_string();
        let Ok(answer) = serde_json::from_str::<Value>(&answer.to_string()) else { return };
        let (shared, chats) = self.handles();
        let open = shared.chat.lock().unwrap().as_ref().map(|chat| (chat.thread_id.clone(), chat.commands.clone()));
        let Some((thread_id, commands)) = open else { return };
        let qt = self.qt_thread();
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            let Some(connection) = shared.connection() else {
                return apply_chat(&qt, &chats, mine, vec![ChatChange::Problem("Not sent: not connected.".into())]);
            };
            match follow::answer(&connection, &thread_id, &id, answer).await {
                Ok(()) => {
                    let _ = commands.send(Command::Answered(id));
                }
                Err(error) => apply_chat(&qt, &chats, mine, vec![ChatChange::Problem(format!("Not sent: {error}"))]),
            }
        });
    }

    pub fn stop(self: Pin<&mut Self>, current: &QString) {
        let current = current.to_string();
        let (shared, chats) = self.handles();
        let open = shared.chat.lock().unwrap().as_ref().map(|chat| chat.thread_id.clone());
        let Some(thread_id) = open.filter(|id| !id.is_empty()) else { return };
        let qt = self.qt_thread();
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            let Some(connection) = shared.connection() else { return };
            match follow::stop(&connection, &thread_id).await {
                Ok(messages) if !messages.is_empty() => {
                    let text = restored_text(&messages, &current);
                    let still = Arc::clone(&chats);
                    let _ = qt.queue(move |session: Pin<&mut qobject::Session>| {
                        if still.load(Ordering::SeqCst) == mine {
                            session.restored(QString::from(text.as_str()));
                        }
                    });
                }
                Ok(_) => {}
                Err(error) => apply_chat(&qt, &chats, mine, vec![ChatChange::Problem(format!("Could not stop: {error}"))]),
            }
        });
    }

    pub fn edit(self: Pin<&mut Self>, entry_id: &QString, current: &QString) {
        let command = Command::Edit { entry_id: entry_id.to_string(), current: current.to_string() };
        if let Some(chat) = self.rust().shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(command);
        }
    }

    /// The open chat's id and the link, for a request of the message box's controls.
    fn chat_link(&self) -> Option<(String, Arc<Connection>)> {
        let shared = &self.rust().shared;
        let thread_id = shared.chat.lock().unwrap().as_ref().map(|chat| chat.thread_id.clone())?;
        (!thread_id.is_empty()).then_some(())?;
        Some((thread_id, shared.connection()?))
    }

    /// Says a control's change failed, in the words the web app's box uses.
    fn could_not_change(qt: &Qt, chats: &Arc<AtomicU64>, mine: u64, error: impl std::fmt::Display) {
        apply_chat(qt, chats, mine, vec![ChatChange::Problem(format!("Could not change it: {error}"))]);
    }

    pub fn open_model_menu(mut self: Pin<&mut Self>) {
        let shared = Arc::clone(&self.rust().shared);
        shared.menu.lock().unwrap().query.clear();
        // The menu shows the list it showed last until the read answers.
        let shown = menu_json(&shared.menu.lock().unwrap());
        self.as_mut().set_model_menu(QString::from(shown.as_str()));
        let Some((thread_id, connection)) = self.chat_link() else { return };
        let qt = self.qt_thread();
        let (chats, mine) = (Arc::clone(&self.rust().chat_generation), self.rust().chat_generation.load(Ordering::SeqCst));
        runtime().spawn(async move {
            // omp's roles are read again too: another chat or omp's terminal may have changed them.
            let (menu, preferences, roles) = tokio::join!(
                models::model_menu(&connection, &thread_id),
                models::read_preferences(&connection),
                models::role_models(&connection, &thread_id)
            );
            if let Ok(Some(roles)) = roles {
                apply_chat(&qt, &chats, mine, vec![roles_change(Some(roles))]);
            }
            let text = {
                let mut data = shared.menu.lock().unwrap();
                if let Ok((models, recent)) = menu {
                    data.models = models;
                    data.recent = recent;
                }
                if let Ok(preferences) = preferences {
                    data.preferences = preferences;
                }
                menu_json(&data)
            };
            let _ = qt.queue(move |session: Pin<&mut qobject::Session>| {
                session.set_model_menu(QString::from(text.as_str()));
            });
        });
    }

    pub fn find_models(self: Pin<&mut Self>, query: &QString) {
        let text = {
            let mut data = self.rust().shared.menu.lock().unwrap();
            data.query = query.to_string();
            menu_json(&data)
        };
        self.set_model_menu(QString::from(text.as_str()));
    }

    pub fn choose_model(self: Pin<&mut Self>, provider: &QString, id: &QString) {
        let Some((thread_id, connection)) = self.chat_link() else { return };
        let model = ChatModel { provider: provider.to_string(), id: id.to_string(), name: String::new() };
        let (qt, chats) = (self.qt_thread(), Arc::clone(&self.rust().chat_generation));
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            match models::set_model(&connection, &thread_id, &model).await {
                // omp's state names the model and the level the model now has.
                Ok(_) => match models::chat_state(&connection, &thread_id).await {
                    Ok(now) => apply_chat(&qt, &chats, mine, vec![model_change(&now)]),
                    Err(error) => Self::could_not_change(&qt, &chats, mine, error),
                },
                Err(error) => Self::could_not_change(&qt, &chats, mine, error),
            }
        });
    }

    pub fn star_model(self: Pin<&mut Self>, key: &QString) {
        self.mark_model(key.to_string(), true);
    }

    pub fn hide_model(self: Pin<&mut Self>, key: &QString) {
        self.mark_model(key.to_string(), false);
    }

    /// Stars (or hides) a model, or takes it back: shown at once, saved on the server, undone when the server refuses.
    fn mark_model(mut self: Pin<&mut Self>, key: String, star: bool) {
        let shared = Arc::clone(&self.rust().shared);
        let Some(connection) = shared.connection() else { return };
        let (favorite, hidden, revision, shown) = {
            let mut data = shared.menu.lock().unwrap();
            let favorite = star.then(|| !data.preferences.favorites.contains(&key));
            let hidden = (!star).then(|| !data.preferences.hidden.contains(&key));
            let (favorites, hiddens) = apply_preference_change(&data.preferences, &key, favorite, hidden);
            let revision = data.preferences.revision.clone();
            data.preferences = Preferences { favorites, hidden: hiddens, revision: revision.clone() };
            (favorite, hidden, revision, menu_json(&data))
        };
        self.as_mut().set_model_menu(QString::from(shown.as_str()));
        let (qt, chats) = (self.qt_thread(), Arc::clone(&self.rust().chat_generation));
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            let saved = models::change_preference(&connection, &revision, &key, favorite, hidden).await;
            let failed = saved.as_ref().err().map(ToString::to_string);
            let now = match saved {
                Ok(saved) => Some(saved),
                Err(_) => models::read_preferences(&connection).await.ok(),
            };
            let text = {
                let mut data = shared.menu.lock().unwrap();
                if let Some(now) = now {
                    data.preferences = now;
                }
                menu_json(&data)
            };
            let _ = qt.queue(move |session: Pin<&mut qobject::Session>| {
                session.set_model_menu(QString::from(text.as_str()));
            });
            if let Some(error) = failed {
                Self::could_not_change(&qt, &chats, mine, error);
            }
        });
    }

    pub fn read_thinking_levels(mut self: Pin<&mut Self>) {
        self.as_mut().set_levels(QString::default());
        let Some((thread_id, connection)) = self.chat_link() else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let levels = models::thinking_levels(&connection, &thread_id).await.unwrap_or_default();
            let text = json!(levels).to_string();
            let _ = qt.queue(move |session: Pin<&mut qobject::Session>| {
                session.set_levels(QString::from(text.as_str()));
            });
        });
    }

    pub fn choose_thinking(mut self: Pin<&mut Self>, level: &QString) {
        let level = level.to_string();
        let Some((thread_id, connection)) = self.chat_link() else { return };
        // Shown at once; omp's state says it again (or what it kept) once the change is in.
        self.as_mut().set_thinking(QString::from(level.as_str()));
        let (qt, chats) = (self.qt_thread(), Arc::clone(&self.rust().chat_generation));
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            if let Err(error) = models::set_thinking(&connection, &thread_id, &level).await {
                Self::could_not_change(&qt, &chats, mine, error);
            }
            if let Ok(now) = models::chat_state(&connection, &thread_id).await {
                apply_chat(&qt, &chats, mine, vec![model_change(&now)]);
            }
        });
    }

    pub fn choose_role(self: Pin<&mut Self>, role: &QString) {
        let Ok(role) = serde_json::from_str::<Value>(&role.to_string()) else { return };
        let Some((thread_id, connection)) = self.chat_link() else { return };
        let (qt, chats) = (self.qt_thread(), Arc::clone(&self.rust().chat_generation));
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            if let Err(error) = models::use_role(&connection, &thread_id, &role).await {
                return Self::could_not_change(&qt, &chats, mine, error);
            }
            let (now, roles) =
                tokio::join!(models::chat_state(&connection, &thread_id), models::role_models(&connection, &thread_id));
            let mut changes = vec![roles_change(roles.ok().flatten())];
            if let Ok(now) = now {
                changes.push(model_change(&now));
            }
            apply_chat(&qt, &chats, mine, changes);
        });
    }

    pub fn set_plan_mode(self: Pin<&mut Self>, enabled: bool) {
        let Some((thread_id, connection)) = self.chat_link() else { return };
        let (qt, chats) = (self.qt_thread(), Arc::clone(&self.rust().chat_generation));
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            match models::set_plan_mode(&connection, &thread_id, enabled).await {
                Ok(status) => apply_chat(&qt, &chats, mine, vec![plan_change(Some(status))]),
                Err(error) => apply_chat(&qt, &chats, mine, vec![ChatChange::Problem(format!("Plan mode: {error}"))]),
            }
        });
    }

    pub fn show_thread(self: Pin<&mut Self>, id: &QString) {
        let id = id.to_string();
        let shared = Arc::clone(&self.rust().shared);
        {
            let mut workbench = shared.workbench.lock().unwrap();
            workbench.shown_id = id.clone();
            workbench.shown = None;
        }
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        apply(&qt, &generation, mine, vec![Change::Thread(String::new())]);
        let Some(connection) = shared.connection() else { return };
        if !id.is_empty() {
            runtime().spawn(async move { read_shown(&qt, &shared, &generation, mine, &connection).await });
        }
    }

    pub fn threads_call(self: Pin<&mut Self>, tag: &QString, method: &QString, args: &QString) {
        let (tag, method) = (tag.to_string(), method.to_string());
        let shared = Arc::clone(&self.rust().shared);
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        let Ok(args) = serde_json::from_str::<Value>(&args.to_string()) else {
            return apply(&qt, &generation, mine, vec![Change::ThreadsFailed(tag, "The request was not JSON.".into())]);
        };
        let Some(connection) = shared.connection() else {
            return apply(&qt, &generation, mine, vec![Change::ThreadsFailed(tag, "Not connected to the server.".into())]);
        };
        runtime().spawn(async move {
            match connection.call(threads::PORT, &method, args).await {
                Ok(result) => {
                    // A thread's summary back (most calls): the list and the thread shown take it at once, as the
                    // `changed` every device hears would.
                    if result["id"].is_string() && result["entries"].is_u64() {
                        let change = json!({ "id": result["id"], "at": result["updatedAt"], "summary": result });
                        take_change(&qt, &shared, &generation, mine, &connection, &change).await;
                    }
                    apply(&qt, &generation, mine, vec![Change::ThreadsAnswered(tag, result.to_string())]);
                }
                Err(error) => apply(&qt, &generation, mine, vec![Change::ThreadsFailed(tag, error.to_string())]),
            }
        });
    }

    pub fn search_by_meaning(self: Pin<&mut Self>, query: &QString) {
        let query = query.to_string().trim().to_owned();
        let shared = Arc::clone(&self.rust().shared);
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        if query.is_empty() {
            return apply(&qt, &generation, mine, vec![Change::Meaning(String::new())]);
        }
        let Some(connection) = shared.connection() else { return };
        apply(&qt, &generation, mine, vec![Change::Meaning(json!({ "query": query, "kind": "searching" }).to_string())]);
        runtime().spawn(async move {
            let found = async {
                let state = connection.call("A0.chatSearch", "state", json!({})).await?;
                if state["settings"]["enabled"] != json!(true) {
                    return Ok(json!({ "query": query, "kind": "off" }));
                }
                let words: String = query.chars().take(1000).collect();
                let result = connection.call("A0.chatSearch", "search", json!({ "query": words, "limit": 20 })).await?;
                Ok::<Value, omp_core::client::CallError>(json!({ "query": query, "kind": "found", "matches": result["matches"] }))
            }
            .await
            .unwrap_or_else(|error| json!({ "query": query, "kind": "failed", "message": error.to_string() }));
            apply(&qt, &generation, mine, vec![Change::Meaning(found.to_string())]);
        });
    }
}

/// Workbench over one connection: the list read, then each `changed` placed (or the list read again), the thread shown
/// kept current; ends with the connection, whose next one starts it again.
async fn follow_threads(qt: Qt, shared: Arc<Shared>, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let Ok(mut events) = connection.subscribe(threads::CHANGED, None) else { return };
    read_list(&qt, &shared, &generation, mine, &connection).await;
    read_shown(&qt, &shared, &generation, mine, &connection).await;
    while let Some(event) = events.recv().await {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        take_change(&qt, &shared, &generation, mine, &connection, &event.payload).await;
    }
    connection.unsubscribe(threads::CHANGED);
}

/// One change to Workbench: placed in the list and the thread shown when it can be, else they are read again.
async fn take_change(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection, change: &Value) {
    let placed = {
        let mut workbench = shared.workbench.lock().unwrap();
        let next = workbench.list.as_ref().and_then(|list| threads::with_change(list, change));
        if let Some(next) = &next {
            workbench.list = Some(next.clone());
        }
        next
    };
    match placed {
        Some(list) => apply(qt, generation, mine, vec![Change::Threads(list.to_string())]),
        None => read_list(qt, shared, generation, mine, connection).await,
    }
    let shown = {
        let mut workbench = shared.workbench.lock().unwrap();
        if workbench.shown_id.is_empty() || change["id"].as_str() != Some(workbench.shown_id.as_str()) {
            return;
        }
        let next = threads::after_change(workbench.shown.as_ref(), change);
        if let Some(next) = &next {
            workbench.shown = Some(next.clone());
        }
        next
    };
    match shown {
        Some(thread) => apply(qt, generation, mine, vec![Change::Thread(thread.to_string())]),
        None => read_shown(qt, shared, generation, mine, connection).await,
    }
}

async fn read_list(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection) {
    match threads::list(connection).await {
        Ok(list) => {
            shared.workbench.lock().unwrap().list = Some(list.clone());
            apply(qt, generation, mine, vec![Change::Threads(list.to_string()), Change::ThreadsProblem(String::new())]);
        }
        Err(error) => apply(qt, generation, mine, vec![Change::ThreadsProblem(error.to_string())]),
    }
}

/// Reads the thread shown, if any; a thread no longer shown when the read comes back is dropped.
async fn read_shown(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection) {
    let id = shared.workbench.lock().unwrap().shown_id.clone();
    if id.is_empty() {
        return;
    }
    let Ok(thread) = threads::read(connection, &id).await else { return };
    let mut workbench = shared.workbench.lock().unwrap();
    if workbench.shown_id != id {
        return;
    }
    workbench.shown = Some(thread.clone());
    drop(workbench);
    apply(qt, generation, mine, vec![Change::Thread(thread.to_string())]);
}

/// The chat's model and thinking level from omp's state (`get_state`).
fn model_change(state: &Value) -> ChatChange {
    let model = ChatModel::of(&state["model"]).map(|model| json!(model).to_string()).unwrap_or_default();
    let thinking = state["thinkingLevel"].as_str().unwrap_or_default().to_owned();
    ChatChange::Model(model, thinking)
}

/// The live model's role and the roles (`get_role_models`); none from a server that predates them.
fn roles_change(roles: Option<Value>) -> ChatChange {
    let roles = roles.unwrap_or(Value::Null);
    let current = roles["current"].as_str().unwrap_or_default().to_owned();
    let list = roles.get("roles").cloned().unwrap_or(json!([]));
    ChatChange::Roles(current, list.to_string())
}

/// Plan mode as QML reads it; empty when it could not be read.
fn plan_change(plan: Option<Value>) -> ChatChange {
    ChatChange::Plan(plan.map(|plan| plan.to_string()).unwrap_or_default())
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
            {"id": "a", "title": "old", "updatedAt": "2026-12-01T00:00:00Z", "turn": "idle", "sessionFile": "/a.jsonl"},
            {"id": "b", "title": "new", "updatedAt": "2026-12-03T00:00:00Z", "turn": "running", "sessionFile": "/b.jsonl"},
        ]});
        let rows: Value = serde_json::from_str(&chat_rows(&listed)).unwrap();
        assert_eq!(rows[0]["id"], "b");
        assert_eq!(rows[0]["running"], true);
        assert_eq!(rows[0]["sessionFile"], "/b.jsonl");
        assert_eq!(rows[1]["running"], false);
    }
}
