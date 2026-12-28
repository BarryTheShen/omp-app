//! The window's place (`omp_core::place`): what its middle shows, the steps back and forward, and which chat is open for
//! it. The dashboard and an agent's page lie over the chat, which stays open under them; one of a chat's helpers over that chat. The first window's is kept on this computer; one
//! beside it begins with a new chat, and its places go with it.

use super::{each_window, kept, one_name, qobject, SessionRust};
use core::pin::Pin;
use cxx_qt::CxxQtType;
use cxx_qt_lib::QString;
use omp_core::drafts::{new_chat_key, LocalDrafts};
use omp_core::kept_boxes::KeptBoxes;
use omp_core::place::{self, Kind, Place, Places};
use omp_core::unsent::Unsent;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Mutex;

/// The windows open beside the first, by number: each one's new chat keeps its words under its own, and the next window
/// takes the first that is free, so what stood in one is there in the next.
static BESIDE: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());

pub(super) struct Stand {
    places: Places,
    /// The chat that is open, as a place.
    chat: Place,
    /// Whose places they are, and where they are kept (none for a window beside the first).
    server: String,
    file: Option<PathBuf>,
    beside: Option<u32>,
}

impl Default for Stand {
    fn default() -> Self {
        Stand { places: Places::default(), chat: Place::new_chat(), server: String::new(), file: None, beside: None }
    }
}

impl Drop for Stand {
    fn drop(&mut self) {
        if let Some(number) = self.beside {
            BESIDE.lock().unwrap().remove(&number);
        }
    }
}

/// The new chat that `first` begins has an id: a window that left it before has it as one of its places. One that had an
/// id the server knows no more begins anew under this one, also in the window that shows it.
pub(super) fn new_chat_has_id(first: &Unsent, thread_id: &str, file: Option<&str>) {
    let is = Place::chat(thread_id, file.unwrap_or_default());
    let was = first.thread_id().map_or_else(|| Place::starting(&first.chat), |id| Place::chat(id, ""));
    if was == is {
        return;
    }
    each_window(move |mut session| {
        if session.as_mut().rust_mut().stand.places.becomes(&was, &is) {
            session.as_mut().publish_place();
            if was.kind == Kind::Chat && session.rust().stand.chat == was {
                session.show_place();
            }
        }
    });
}

/// A chat is being deleted: no window goes back to it. One that shows it goes on until it is gone.
pub(super) fn chat_goes(thread_id: &str) {
    let going = Place::chat(thread_id, "");
    each_window(move |mut session| {
        let mut rust = session.as_mut().rust_mut();
        if rust.stand.places.now().open_chat().as_ref() != Some(&going) {
            rust.stand.places.forget(&going);
            session.publish_place();
        }
    });
}

/// A chat was deleted: no window shows it any more.
pub(super) fn chat_is_gone(thread_id: &str) {
    let gone = Place::chat(thread_id, "");
    each_window(move |mut session| {
        let mut rust = session.as_mut().rust_mut();
        rust.stand.places.forget(&gone);
        let was_open = rust.stand.chat == gone;
        session.as_mut().publish_place();
        if was_open {
            session.start_new_chat();
        }
    });
}

/// An agent was deleted here: no window stands at its page, or goes back to it.
fn agent_is_gone(id: &str) {
    let gone = Place::agent(id);
    each_window(move |mut session| {
        session.as_mut().rust_mut().stand.places.forget(&gone);
        session.as_mut().publish_place();
        session.show_place();
    });
}

impl SessionRust {
    /// Nothing was said yet in the chat that is open: the server forgets it with its omp.
    pub(super) fn is_new_chat(&self) -> bool {
        self.stand.chat.kind == Kind::New
    }

    /// Where this window's new chat keeps what stands in its box.
    pub(super) fn new_chat_key(&self) -> String {
        new_chat_key(&self.stand.beside.map(|number| format!("window-{number}")).unwrap_or_default())
    }
}

impl qobject::Session {
    /// A window beside the first, as it opens.
    pub(super) fn stands_beside(mut self: Pin<&mut Self>) {
        let mut taken = BESIDE.lock().unwrap();
        let number = (2..).find(|number| !taken.contains(number)).unwrap_or(2);
        taken.insert(number);
        self.as_mut().rust_mut().stand.beside = Some(number);
    }

    /// The server is known: the window is where it was with it.
    pub fn restore_place(mut self: Pin<&mut Self>) {
        let server = self.server().to_string();
        // This computer's own server is told anew as it starts, at another address.
        if server.is_empty() || self.rust().stand.server == one_name(&server) {
            return;
        }
        let (places, file) = match self.rust().stand.beside {
            Some(_) => (Places::default(), None),
            None => {
                let file = kept::state_file(&place::file(one_name(&server)));
                let own = file.as_ref().filter(|file| kept::holds(file)).map(|file| Places::from_json(&kept::read(file)));
                (own.unwrap_or_else(|| places_of_before(&server)), file)
            }
        };
        let mut rust = self.as_mut().rust_mut();
        let stand = &mut rust.stand;
        one_name(&server).clone_into(&mut stand.server);
        (stand.places, stand.file) = (places, file);
        self.as_mut().publish_place();
        self.show_place();
    }

    /// The chat that was open is let go of, and with it the server's places.
    pub(super) fn leave_place(mut self: Pin<&mut Self>) {
        let mut rust = self.as_mut().rust_mut();
        rust.stand.server.clear();
        rust.stand.file = None;
        rust.stand.chat = Place::new_chat();
        self.as_mut().set_fresh(false);
    }

    fn publish_place(mut self: Pin<&mut Self>) {
        let shown = {
            let Stand { places, file, .. } = &self.rust().stand;
            if let Some(file) = file {
                kept::write(file, &json!(places));
            }
            let now = places.now();
            self.rust().shared.covered.store(!matches!(now.kind, Kind::Chat | Kind::New), Ordering::SeqCst);
            json!({ "kind": now.kind, "id": now.id, "file": now.file, "chat": now.of.as_ref().map(|chat| &chat.id), "back": places.can_go_back(), "forward": places.can_go_forward(), "panel": places.panel })
        };
        self.as_mut().set_place(QString::from(shown.to_string().as_str()));
        if self.rust().shared.window_active.load(Ordering::SeqCst) {
            self.inbox_seen();
        }
    }

    /// The place's chat opens, unless it is the one that is open.
    fn show_place(self: Pin<&mut Self>) {
        let stand = &self.rust().stand;
        let now = stand.places.now();
        let now = now.open_chat().unwrap_or_else(|| now.clone());
        let stands = now == stand.chat && self.rust().shared.chat.lock().unwrap().is_some() && self.chat_state().to_string() != "failed";
        match now.kind {
            Kind::Chat if !stands => self.follow_saved(&now.id, &now.file),
            Kind::New if !stands => self.start_new_chat(),
            _ => {}
        }
    }

    fn go(mut self: Pin<&mut Self>, place: Place) {
        self.as_mut().rust_mut().stand.places.go(place);
        self.as_mut().publish_place();
        self.show_place();
    }

    pub fn open_chat(self: Pin<&mut Self>, id: &QString, session_file: &QString) {
        let id = id.to_string();
        if !id.is_empty() {
            self.go(Place::chat(&id, &session_file.to_string()));
        }
    }

    pub fn new_chat(self: Pin<&mut Self>) {
        self.go(Place::new_chat());
    }

    pub fn open_dashboard(self: Pin<&mut Self>) {
        self.go(Place::dashboard());
    }

    pub fn open_agent(self: Pin<&mut Self>, id: &QString) {
        let id = id.to_string();
        if !id.is_empty() {
            self.go(Place::agent(&id));
        }
    }

    pub fn open_helper(self: Pin<&mut Self>, chat: &QString, chat_file: &QString, id: &QString, file: &QString) {
        let [chat, chat_file, id, file] = [chat, chat_file, id, file].map(|part| part.to_string());
        if !chat.is_empty() && !id.is_empty() {
            self.go(Place::helper(&id, &file, &chat, &chat_file));
        }
    }

    pub fn leave_helper(mut self: Pin<&mut Self>) {
        if self.as_mut().rust_mut().stand.places.leave_helper() {
            self.as_mut().publish_place();
            self.show_place();
        }
    }

    pub fn agent_gone(&self, id: &QString) {
        agent_is_gone(&id.to_string());
    }

    /// The agents there are now, as the server says them (`AgentsResult`).
    pub(super) fn agents_are(mut self: Pin<&mut Self>, listed: &Value) {
        let Some(agents) = listed["agents"].as_array() else { return };
        self.as_mut().give_jobs_again();
        if self.as_mut().rust_mut().stand.places.agents_are(|id| agents.iter().any(|agent| agent["id"] == id)) {
            self.publish_place();
        }
    }

    pub fn go_back(mut self: Pin<&mut Self>) {
        if self.as_mut().rust_mut().stand.places.go_back() {
            self.as_mut().publish_place();
            self.show_place();
        }
    }

    pub fn go_forward(mut self: Pin<&mut Self>) {
        if self.as_mut().rust_mut().stand.places.go_forward() {
            self.as_mut().publish_place();
            self.show_place();
        }
    }

    pub fn keep_panel(mut self: Pin<&mut Self>, panel: &QString) {
        self.as_mut().rust_mut().stand.places.panel = panel.to_string();
        self.publish_place();
    }

    /// This chat opens from here on.
    pub(super) fn chat_opens(mut self: Pin<&mut Self>, id: &str, file: &str) {
        self.as_mut().rust_mut().stand.chat = Place::chat(id, file);
    }

    pub(super) fn new_chat_opens(mut self: Pin<&mut Self>) {
        self.as_mut().rust_mut().stand.chat = Place::new_chat();
    }

    /// A message goes into the chat that has no id yet, only this name.
    pub(super) fn new_chat_goes(self: Pin<&mut Self>, name: &str) {
        self.chat_is(Place::starting(name));
    }

    /// The chat that is open is this one from now on: a new one whose message goes, one that has its id or its file.
    fn chat_is(mut self: Pin<&mut Self>, is: Place) {
        let mut rust = self.as_mut().rust_mut();
        let stand = &mut rust.stand;
        if stand.chat == is && (stand.chat.file == is.file || is.file.is_empty()) {
            return;
        }
        let was = std::mem::replace(&mut stand.chat, is.clone());
        if stand.places.becomes(&was, &is) {
            self.publish_place();
        }
    }

    /// Looks at the chat that is open once its rows changed. A new one is a chat from its first row on: before that it
    /// has no file, and is gone once the window leaves it.
    pub(super) fn chat_has_rows(self: Pin<&mut Self>) {
        let id = self.chat_id().to_string();
        let new = self.rust().stand.chat.kind == Kind::New;
        if id.is_empty() || new && matches!(self.transcript().to_string().as_str(), "" | "[]") {
            return;
        }
        // One kept ready has no id of its own yet.
        if id.starts_with("provisional-") {
            return self.chat_is(Place::starting(&id));
        }
        let file = {
            let chat = self.rust().shared.chat.lock().unwrap();
            chat.as_ref().filter(|chat| chat.thread_id == id).and_then(|chat| chat.session_file.clone())
        };
        self.chat_is(Place::chat(&id, &file.unwrap_or_default()));
    }

    /// The new chat's box, when it is empty, takes what stood in the next of the new chats that were begun in windows of a
    /// version with workspaces.
    pub(super) fn take_begun(mut self: Pin<&mut Self>) {
        if self.rust().stand.places.begun.is_empty() {
            return;
        }
        let (server, key) = (self.server().to_string(), self.rust().new_chat_key());
        if kept_at(&server, &key).is_some() {
            return;
        }
        let begun = std::mem::take(&mut self.as_mut().rust_mut().stand.places.begun);
        let mut left = begun.into_iter().skip_while(|from| kept_at(&server, from).is_none());
        if let Some(from) = left.next() {
            if let Some(local) = LocalDrafts::for_server(&server) {
                local.rename(&from, &key);
            }
            if let Some(boxes) = KeptBoxes::here() {
                boxes.rename(one_name(&server), &from, &key);
            }
        }
        self.as_mut().rust_mut().stand.places.begun = left.collect();
        self.publish_place();
    }
}

/// When something was last put into the box `key`, its words or an attachment; none for an empty one.
fn kept_at(server: &str, key: &str) -> Option<u64> {
    let words = LocalDrafts::for_server(server).and_then(|local| local.kept_at(key));
    words.max(KeptBoxes::here().and_then(|boxes| boxes.kept_at(one_name(server), key)))
}

/// Where a version with workspaces left the window. Of its new chats the one in front comes first, then the newest.
fn places_of_before(server: &str) -> Places {
    let own = kept::state_file(&place::workspaces_file(server)).filter(|file| kept::holds(file));
    let Some(file) = own.or_else(|| kept::state_file(&place::workspaces_file(""))) else { return Places::default() };
    let mut places = Places::from_workspaces(&kept::read(&file));
    let front = places.begun.first().filter(|_| places.now().kind == Kind::New).cloned();
    places.begun.retain(|key| kept_at(server, key).is_some());
    places.begun.sort_by_key(|key| (Some(key) != front.as_ref(), std::cmp::Reverse(kept_at(server, key))));
    places
}
