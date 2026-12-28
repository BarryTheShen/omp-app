//! What the person posted in Workbench (a thread, a message in one, what they gave a question) that the server has not
//! answered yet, as the web app keeps it (`panels/workbench/outbox.ts`). It shows at once where it belongs, marked
//! "Sending…" (`sending`): over a slow link the answer took up to 170 s, in which the box was busy or empty and nothing
//! said where the words had gone (the owner, from China, Dec 22). A post goes until the server has it, under one id, and is
//! kept on this computer meanwhile, so it also goes on after a restart of the app.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::kept;

/// Where the posts on their way are kept (`kept::state_file`).
pub const FILE: &str = "workbench-outbox.json";
/// A post older than this is not sent any more after a restart: its words go back to its box.
pub const KEPT_FOR_MS: u64 = 24 * 60 * 60_000;
/// This computer's clock and the server's may be this far apart when a post is looked for among what the server has.
const CLOCKS_APART_MS: u64 = 60_000;
/// Before the ids that stand in for a thread or an entry the server has not answered for; no server gives one out.
const STAND_IN: &str = "sending";

/// One post: `method` is `open` (a thread), `message`, or what a question was given (`answer`, `putAway`), `args` the
/// call's own.
#[derive(Clone, Debug, PartialEq)]
pub struct Outgoing {
    /// Stands in for the thread's (or the entry's) id until the server has given it one.
    pub id: String,
    pub send_id: String,
    /// The server it is for; empty in what an app before this one kept (the server shown then).
    pub server: String,
    /// When it was sent, ms.
    pub at: u64,
    pub method: String,
    pub args: Value,
}

impl Outgoing {
    fn of(kept: &Value) -> Option<Outgoing> {
        let text = |key: &str| kept[key].as_str().map(str::to_owned);
        Some(Outgoing {
            id: text("id")?,
            send_id: text("sendId")?,
            server: text("server").unwrap_or_default(),
            at: kept["at"].as_u64()?,
            method: text("method")?,
            args: kept["args"].clone(),
        })
    }

    fn json(&self) -> Value {
        json!({
            "id": self.id, "sendId": self.send_id, "server": self.server, "at": self.at, "method": self.method,
            "args": self.args,
        })
    }

    fn text(&self) -> &str {
        self.args["text"].as_str().unwrap_or_default()
    }

    fn opens(&self) -> bool {
        self.method == "open"
    }

    /// The question it answers or puts away, `<thread>:<ask>:<question>`; none for words.
    pub fn question(&self) -> Option<String> {
        if !matches!(self.method.as_str(), "answer" | "putAway") {
            return None;
        }
        let [thread, ask, question] = ["id", "ask", "questionId"].map(|name| self.args[name].as_str().unwrap_or_default());
        Some(format!("{thread}:{ask}:{question}"))
    }

    /// The box it came from (`Workbench.qml`'s kept texts), which gets the words back when it does not go.
    pub fn from_box(&self) -> String {
        if self.opens() {
            format!("compose:{}", self.args["to"]["threadId"].as_str().unwrap_or_default())
        } else {
            format!("reply:{}", self.args["id"].as_str().unwrap_or_default())
        }
    }

    /// The words as they were typed.
    pub fn words(&self) -> &str {
        self.text()
    }

    /// Its pictures, as omp's image blocks.
    pub fn images(&self) -> &[Value] {
        self.args["images"].as_array().map_or(&[], Vec::as_slice)
    }

    fn entry(&self) -> Value {
        self.entry_as(&self.id)
    }

    /// The entry it will be, under `id`: a thread's first, or a message in one. Its pictures are named as the server
    /// names them (the contracts' `workThreadImageName`).
    fn entry_as(&self, id: &str) -> Value {
        let mut entry = json!({ "id": id, "at": self.at, "by": { "kind": "person" }, "text": self.text(), "sending": true });
        let images = self.images().iter().enumerate().map(|(place, image)| {
            let mime = image["mimeType"].as_str().unwrap_or("image/png");
            let ending = match mime {
                "image/jpeg" => "jpg",
                "image/gif" => "gif",
                "image/webp" => "webp",
                _ => "png",
            };
            let bytes = bytes_of(image["data"].as_str().unwrap_or_default());
            json!({ "name": format!("{id}-{}.{ending}", place + 1), "mimeType": mime, "bytes": bytes })
        });
        let images: Vec<Value> = images.collect();
        if !images.is_empty() {
            entry["images"] = Value::Array(images);
        }
        if self.opens() {
            entry["type"] = json!("created");
            entry["title"] = self.args["title"].clone();
            entry["kind"] = json!("new");
            entry["owner"] = self.args["to"]["threadId"].clone();
        } else {
            entry["type"] = json!("message");
        }
        entry
    }

    /// The thread it will be, as the list shows it.
    fn thread(&self) -> Value {
        let text = self.text();
        let last = (!text.is_empty()).then(|| json!({ "type": "created", "text": text, "at": self.at }));
        json!({
            "id": self.id, "title": self.args["title"], "kind": "new", "state": "open",
            "owner": self.args["to"]["threadId"], "createdAt": self.at, "createdBy": { "kind": "person" },
            "updatedAt": self.at, "progress": null, "unanswered": 0, "links": [], "last": last, "entries": 1,
            "named": "first-words", "sending": true,
        })
    }
}

pub fn is_stand_in(id: &str) -> bool {
    id.starts_with(STAND_IN)
}

#[derive(Default)]
pub struct Outbox {
    posts: Vec<Outgoing>,
    /// The threads that were shown under a stand-in, by it.
    arrived: HashMap<String, String>,
    /// The last posts with pictures that the server has: their entries come from it, the pictures are here.
    with_pictures: Vec<Outgoing>,
    /// What waits for another server: kept in the file until the app shows that one.
    elsewhere: Vec<Outgoing>,
    file: Option<PathBuf>,
}

/// Posts whose pictures are kept after the server has them, until its entries have been drawn.
const KEPT_WITH_PICTURES: usize = 6;

/// How many bytes base64 `data` stands for.
fn bytes_of(data: &str) -> usize {
    data.len() / 4 * 3 - data.bytes().rev().take(2).filter(|byte| *byte == b'=').count()
}

impl Outbox {
    /// What an earlier run, or a window that closed, still had on its way to the server shown (`here`), shown again;
    /// those too old to go are returned.
    pub fn resume(file: Option<PathBuf>, here: impl Fn(&str) -> bool, now: u64) -> (Outbox, Vec<Outgoing>) {
        let kept = file.as_deref().map(kept::read).unwrap_or(Value::Null);
        let posts: Vec<Outgoing> = kept.as_array().into_iter().flatten().filter_map(Outgoing::of).collect();
        let (posts, elsewhere): (Vec<Outgoing>, Vec<Outgoing>) =
            posts.into_iter().partition(|post| post.server.is_empty() || here(&post.server));
        let (posts, late) = posts.into_iter().partition(|post| now.saturating_sub(post.at) <= KEPT_FOR_MS);
        let outbox = Outbox { posts, elsewhere, file, ..Outbox::default() };
        outbox.save();
        (outbox, late)
    }

    pub fn posts(&self) -> &[Outgoing] {
        &self.posts
    }

    /// Shows a post from the press on, and keeps it until `done`.
    pub fn add(&mut self, server: &str, method: &str, args: Value, send_id: String, now: u64) -> Outgoing {
        let id = format!("{STAND_IN}{}", send_id.trim_start_matches("send-").replace('-', ""));
        let post = Outgoing { id, send_id, server: server.to_owned(), at: now, method: method.to_owned(), args };
        self.posts.push(post.clone());
        self.save();
        post
    }

    /// What a post goes with in the end, as the server will have it: its entry is found by that.
    pub fn goes_with(&mut self, id: &str, args: &Value) {
        if let Some(post) = self.posts.iter_mut().find(|post| post.id == id) {
            post.args.clone_from(args);
        }
        self.save();
    }

    /// Takes over a post made before the kept ones were read.
    pub fn keep(&mut self, post: Outgoing) {
        self.posts.push(post);
        self.save();
    }

    /// The server has it (`thread`: the id it gave a new thread), or it failed for good: it is no longer on its way.
    pub fn done(&mut self, id: &str, thread: Option<&str>) {
        if let Some(thread) = thread {
            self.arrived.insert(id.to_owned(), thread.to_owned());
        }
        if let Some(at) = self.posts.iter().position(|post| post.id == id) {
            let post = self.posts.remove(at);
            if !post.images().is_empty() {
                self.with_pictures.insert(0, post);
                self.with_pictures.truncate(KEPT_WITH_PICTURES);
            }
        }
        self.save();
    }

    /// The picture `name` of the thread `read` (`{summary, entries}`) when it was sent from here (`{data, mimeType}`): it
    /// shows at once, and is not fetched back over the link it has just gone up.
    pub fn picture(&self, read: &Value, name: &str) -> Option<Value> {
        let thread = read["summary"]["id"].as_str()?;
        let (entry, place) = read["entries"].as_array()?.iter().find_map(|entry| {
            let place = entry["images"].as_array()?.iter().position(|image| image["name"] == name)?;
            Some((entry, place))
        })?;
        let images = entry["images"].as_array()?;
        // Two messages of a picture each may say the same; their pictures' sizes tell them apart.
        let same_sizes = |post: &Outgoing| {
            post.images().len() == images.len()
                && images.iter().zip(post.images()).all(|(theirs, sent)| {
                    theirs["bytes"].as_u64() == Some(bytes_of(sent["data"].as_str().unwrap_or_default()) as u64)
                })
        };
        self.posts
            .iter()
            .chain(&self.with_pictures)
            .find(|post| {
                let into = if post.opens() { post.id.as_str() } else { post.args["id"].as_str().unwrap_or_default() };
                entry["id"] == post.id.as_str()
                    || (entry["by"]["kind"] == "person"
                        && (entry["type"] == "created") == post.opens()
                        && entry["text"] == post.args["text"]
                        && self.real_id(into).as_deref() == Some(thread)
                        && same_sizes(post))
            })
            .and_then(|post| post.images().get(place).cloned())
    }

    /// The thread a post opened, as read, so that it opens with no read: its summary, and its first entry.
    pub fn opened(post: &Outgoing, summary: &Value) -> Value {
        let mut entry = post.entry_as("e1");
        if let Some(entry) = entry.as_object_mut() {
            entry.remove("sending");
        }
        json!({ "summary": summary, "entries": [entry] })
    }

    /// The thread `id` stands in for, once the server has it; `None` while it is still on its way.
    pub fn real_id(&self, id: &str) -> Option<String> {
        if let Some(thread) = self.arrived.get(id) {
            return Some(thread.clone());
        }
        (!is_stand_in(id)).then(|| id.to_owned())
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        let kept: Vec<Value> = self.posts.iter().chain(&self.elsewhere).map(Outgoing::json).collect();
        if kept.is_empty() {
            kept::forget(file);
        } else {
            kept::write(file, &Value::from(kept));
        }
    }

    /// The list (`A0.threads.list`) with the threads on their way in front, those it does not hold yet: the server tells
    /// of a new thread just before it answers for it.
    pub fn with_threads(&self, list: &Value) -> Value {
        let threads = list["threads"].as_array();
        let held = |post: &Outgoing| {
            threads.into_iter().flatten().any(|thread| {
                thread["createdBy"]["kind"] == "person"
                    && thread["title"] == post.args["title"]
                    && thread["createdAt"].as_u64().is_some_and(|at| at + CLOCKS_APART_MS > post.at)
            })
        };
        let going: Vec<Value> =
            self.posts.iter().rev().filter(|post| post.opens() && !held(post)).map(Outgoing::thread).collect();
        if going.is_empty() {
            return list.clone();
        }
        let mut list = if list.is_object() { list.clone() } else { json!({ "threads": [], "chats": [] }) };
        if let Some(threads) = list["threads"].as_array_mut() {
            threads.splice(0..0, going);
        }
        list
    }

    /// A thread as read (`{summary, entries}`) with the messages on their way into it below its entries; a thread that
    /// is on its way itself as it will be.
    pub fn with_messages(&self, id: &str, read: Option<&Value>) -> Option<Value> {
        let mut thread = match read {
            Some(read) => read.clone(),
            None => {
                let post = self.posts.iter().find(|post| post.id == id)?;
                json!({ "summary": post.thread(), "entries": [post.entry()] })
            }
        };
        let held: Vec<Value> = thread["entries"].as_array().cloned().unwrap_or_default();
        let going = self.posts.iter().filter(|post| {
            post.method == "message"
                && (post.args["id"] == id || self.arrived.get(post.args["id"].as_str().unwrap_or_default()).is_some_and(|real| real == id))
                && !held.iter().any(|entry| {
                    entry["type"] == "message"
                        && entry["by"]["kind"] == "person"
                        && entry["text"] == post.args["text"]
                        && entry["at"].as_u64().is_some_and(|at| at + CLOCKS_APART_MS > post.at)
                })
        });
        let going: Vec<Value> = going.map(Outgoing::entry).collect();
        if let Some(entries) = thread["entries"].as_array_mut() {
            entries.extend(going);
        }
        Some(thread)
    }
}

/// The file the posts are kept in on this computer.
pub fn file() -> Option<PathBuf> {
    kept::state_file(FILE)
}

/// Whether anything is kept in `file` (for a test).
pub fn is_kept(file: &Path) -> bool {
    kept::holds(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: u64 = 60 * 60_000;
    const HERE: &str = "https://here.test";

    fn open(text: &str) -> Value {
        json!({ "title": text, "text": text, "kind": "new", "to": { "kind": "chat", "threadId": "chat-1" } })
    }

    #[test]
    fn a_new_thread_shows_from_the_press_on_and_leaves_as_the_servers_comes() {
        let mut outbox = Outbox::default();
        let post = outbox.add(HERE, "open", open("Menus are slow"), "send-1a-2b".into(), 10 * HOUR);
        assert!(is_stand_in(&post.id));
        let list = json!({ "threads": [{ "id": "t1", "title": "Older", "createdBy": { "kind": "person" }, "createdAt": HOUR }] });
        let shown = outbox.with_threads(&list);
        assert_eq!(shown["threads"][0]["title"], "Menus are slow");
        assert_eq!(shown["threads"][0]["sending"], true);
        assert_eq!(shown["threads"][1]["id"], "t1");
        // It opens too, and takes a message, both before the server knows the thread.
        let reply = outbox.add(HERE, "message", json!({ "id": post.id, "text": "and the list" }), "send-3".into(), 10 * HOUR + 5);
        let thread = outbox.with_messages(&post.id, None).unwrap();
        assert_eq!(thread["entries"][0]["type"], "created");
        assert_eq!(thread["entries"][1]["text"], "and the list");
        assert_eq!(outbox.real_id(&post.id), None);
        // The server's own copy comes with a change before the answer: shown once.
        let told = json!({ "threads": [{ "id": "t2", "title": "Menus are slow", "createdBy": { "kind": "person" }, "createdAt": 10 * HOUR + 900 }] });
        assert_eq!(outbox.with_threads(&told)["threads"].as_array().unwrap().len(), 1);
        outbox.done(&post.id, Some("t2"));
        assert_eq!(outbox.real_id(&post.id).as_deref(), Some("t2"));
        // The message written meanwhile shows in the server's thread.
        let read = json!({ "summary": { "id": "t2" }, "entries": [{ "id": "e1", "type": "created" }] });
        assert_eq!(outbox.with_messages("t2", Some(&read)).unwrap()["entries"][1]["id"], reply.id.as_str());
        outbox.done(&reply.id, None);
        assert_eq!(outbox.with_messages("t2", Some(&read)).unwrap(), read);
    }

    #[test]
    fn a_sent_picture_is_shown_from_here_also_once_the_server_has_it() {
        let picture = |data: &str| json!({ "data": data, "mimeType": "image/png" });
        let (small, large) = (picture("AAAA"), picture("AAAAAAA="));
        let mut args = open("Look");
        args["images"] = json!([small]);
        let mut outbox = Outbox::default();
        let post = outbox.add(HERE, "open", args, "send-1".into(), HOUR);
        let shown = outbox.with_messages(&post.id, None).unwrap();
        let name = shown["entries"][0]["images"][0]["name"].as_str().unwrap().to_owned();
        assert_eq!(outbox.picture(&shown, &name), Some(small.clone()));
        outbox.done(&post.id, Some("t1"));
        let opened = Outbox::opened(&post, &json!({ "id": "t1", "entries": 1 }));
        assert_eq!(opened["entries"][0]["images"], json!([{ "name": "e1-1.png", "mimeType": "image/png", "bytes": 3 }]));
        assert_eq!(opened["entries"][0].get("sending"), None);
        assert_eq!(outbox.picture(&opened, "e1-1.png"), Some(small.clone()));
        // Two messages with the same words, a picture of another size each.
        for (at, image) in [&small, &large].into_iter().enumerate() {
            let args = json!({ "id": "t1", "text": "[Image #1]", "images": [image] });
            let sent = outbox.add(HERE, "message", args, format!("send-m{at}"), HOUR);
            outbox.done(&sent.id, None);
        }
        let theirs = |id: &str, bytes: u64| {
            json!({ "id": id, "type": "message", "by": { "kind": "person" }, "at": HOUR, "text": "[Image #1]",
                    "images": [{ "name": format!("{id}-1.png"), "mimeType": "image/png", "bytes": bytes }] })
        };
        let read = json!({ "summary": { "id": "t1" }, "entries": [theirs("e2", 3), theirs("e3", 5), theirs("e4", 9)] });
        assert_eq!(outbox.picture(&read, "e2-1.png"), Some(small));
        assert_eq!(outbox.picture(&read, "e3-1.png"), Some(large));
        // One sent from elsewhere is read from the server.
        assert_eq!(outbox.picture(&read, "e4-1.png"), None);
    }

    #[test]
    fn an_answer_on_its_way_names_its_question_and_is_no_message() {
        let folder = std::env::temp_dir().join(format!("omp-outbox-answers-{}", std::process::id()));
        let file = folder.join(FILE);
        let (mut outbox, _) = Outbox::resume(Some(file.clone()), |server| server == HERE, HOUR);
        let args = json!({ "id": "t1", "ask": "e2", "questionId": "name", "answer": { "picked": [], "typed": "Atlas", "skipped": false } });
        outbox.add(HERE, "answer", args.clone(), "send-1".into(), HOUR);
        outbox.add(HERE, "message", json!({ "id": "t1", "text": "Hello" }), "send-2".into(), HOUR);
        let read = json!({ "summary": { "id": "t1" }, "entries": [] });
        assert_eq!(outbox.with_messages("t1", Some(&read)).unwrap()["entries"].as_array().unwrap().len(), 1);
        // After a restart it goes on as it was.
        let (again, _) = Outbox::resume(Some(file), |server| server == HERE, 2 * HOUR);
        let questions: Vec<Option<String>> = again.posts().iter().map(Outgoing::question).collect();
        assert_eq!(questions, [Some("t1:e2:name".to_owned()), None]);
        assert_eq!(again.posts()[0].args, args);
        let _ = std::fs::remove_dir_all(folder);
    }

    #[test]
    fn a_thread_of_the_same_words_from_an_hour_ago_hides_nothing() {
        let mut outbox = Outbox::default();
        outbox.add(HERE, "open", open("Again"), "send-1".into(), 10 * HOUR);
        let list = json!({ "threads": [{ "id": "t1", "title": "Again", "createdBy": { "kind": "person" }, "createdAt": 9 * HOUR }] });
        assert_eq!(outbox.with_threads(&list)["threads"].as_array().unwrap().len(), 2);
        assert_eq!(outbox.with_threads(&Value::Null)["threads"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_restart_goes_on_with_what_was_on_its_way_and_gives_an_old_one_back() {
        let folder = std::env::temp_dir().join(format!("omp-outbox-{}", std::process::id()));
        let file = folder.join(FILE);
        let (mut outbox, late) = Outbox::resume(Some(file.clone()), |server| server == HERE, HOUR);
        assert!(late.is_empty());
        outbox.add(HERE, "open", open("First"), "send-1".into(), HOUR);
        outbox.add(HERE, "message", json!({ "id": "t9", "text": "Second" }), "send-2".into(), 20 * HOUR);
        let (mut again, late) = Outbox::resume(Some(file.clone()), |server| server == HERE, 30 * HOUR);
        assert_eq!(late.iter().map(|post| (post.from_box(), post.words())).collect::<Vec<_>>(), [("compose:chat-1".to_owned(), "First")]);
        assert_eq!(again.posts().len(), 1);
        assert_eq!((again.posts()[0].send_id.as_str(), again.posts()[0].from_box().as_str()), ("send-2", "reply:t9"));
        // Another server shown sends none of them, and leaves them for theirs.
        let (mut other, late) = Outbox::resume(Some(file.clone()), |server| server == "https://other.test", 30 * HOUR);
        assert!(other.posts().is_empty() && late.is_empty());
        let there = other.add("https://other.test", "open", open("There"), "send-3".into(), 30 * HOUR);
        other.done(&there.id, None);
        assert_eq!(Outbox::resume(Some(file.clone()), |server| server == HERE, 30 * HOUR).0.posts().len(), 1);
        let id = again.posts()[0].id.clone();
        again.done(&id, None);
        assert!(!is_kept(&file));
        let _ = std::fs::remove_dir_all(folder);
    }
}
