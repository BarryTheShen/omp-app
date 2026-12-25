//! The message box's attachments, as the web box keeps them (`apps/ui/src/chat/Composer.tsx`): pictures that go with
//! the next message, each named in its text by its marker, and any other file uploaded into the chat's own folder as it
//! is attached, then named in a paragraph after the text. The rules for the text (markers, the paragraph, a paste of
//! copied files) are QML's `attach.mjs`, held to the web's; this keeps what the box holds and moves the bytes.

use super::{ask, files_step, pictures_ahead, qobject, start_picture, OnWindow, Qt, Shared};
use crate::clipboard::ffi as clipboard;
use crate::light_copy::light_copy;
use crate::runtime::runtime;
use core::pin::Pin;
use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::QString;
use omp_core::asks;
use omp_core::client::Connection;
use omp_core::drafts::NEW_CHAT_KEY;
use omp_core::kept_boxes::{picture_id, KeptBox, KeptBoxes, KeptFile, KeptPicture};
use omp_core::pictures::{self, Picture, MAX_FILE_BYTES, MAX_IMAGE_BYTES, THREAD_PICTURES_MAX};
use omp_core::upload;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

/// A picture in the box: omp's image block, its cache file for the chip, and what it is kept by (`kept_boxes.rs`).
struct HeldPicture {
    id: u32,
    kept: String,
    name: String,
    picture: Picture,
    thumb: String,
}

/// A file in the box: in the chat's folder, on its way there (`progress`), or not up, with why (`failed`).
struct HeldFile {
    id: u32,
    name: String,
    size: String,
    progress: Option<f64>,
    /// Uploaded from this box and not sent: taking it out of the box takes it out of the folder too.
    own: bool,
    /// The chat's folder it went to, once uploaded.
    folder: Option<String>,
    /// Where it is on this computer.
    path: Option<PathBuf>,
    failed: Option<String>,
    cancelled: Arc<AtomicBool>,
}

/// Why a file that comes back with its box after a start is not up.
const APP_CLOSED: &str = "It was not uploaded yet when the app closed.";
/// An uploaded file is in the folder of its chat, and a new chat's box comes back in another new chat.
const OTHER_CHAT: &str = "It went to a chat that was not begun.";

/// What the box holds.
#[derive(Default)]
pub(super) struct Held {
    pictures: Vec<HeldPicture>,
    files: Vec<HeldFile>,
    last_id: u32,
    /// Pictures pasted so far, which names the next one ("Pasted image N").
    pasted: u32,
}

impl Held {
    fn new_id(&mut self) -> u32 {
        self.last_id += 1;
        self.last_id
    }

    fn picture_bytes(&self) -> u64 {
        self.pictures.iter().map(|held| weight(&held.kept, held.picture.bytes)).sum()
    }

    fn view(&self) -> String {
        let pictures: Vec<Value> =
            self.pictures.iter().map(|held| json!({ "id": held.id, "name": held.name, "thumb": held.thumb })).collect();
        let files: Vec<Value> = self
            .files
            .iter()
            .map(|held| {
                let again = held.failed.is_some() && held.path.as_deref().is_some_and(Path::exists);
                json!({
                    "id": held.id, "name": held.name, "size": held.size, "progress": held.progress, "own": held.own,
                    "failed": held.failed, "again": again,
                })
            })
            .collect();
        json!({ "pictures": pictures, "files": files }).to_string()
    }

    /// Adds a picture; answers its number and size, for its marker.
    fn add_picture(&mut self, name: String, picture: Picture) -> Value {
        let thumb = pictures::saved_url(&picture.mime, &picture.data).unwrap_or_default();
        let size = picture.size.map(|(width, height)| json!({ "width": width, "height": height }));
        let id = self.new_id();
        let kept = KeptBoxes::here().map(|boxes| boxes.put(&picture.data)).unwrap_or_default();
        self.pictures.push(HeldPicture { id, kept, name, picture, thumb });
        json!({ "n": self.pictures.len(), "size": size })
    }

    /// What of it is worth keeping: how far a file on its way is, is not.
    fn worth_keeping(&self) -> KeptBox {
        let picture = |held: &HeldPicture| KeptPicture {
            id: held.kept.clone(),
            name: held.name.clone(),
            mime: held.picture.mime.clone(),
            bytes: held.picture.bytes,
        };
        let file = |held: &HeldFile| KeptFile {
            name: held.name.clone(),
            size: held.size.clone(),
            folder: held.folder.clone(),
            own: held.own,
            path: held.path.as_ref().map(|path| path.to_string_lossy().into_owned()),
            waits: held.progress.is_some() || held.failed.is_some(),
        };
        KeptBox { pictures: self.pictures.iter().map(picture).collect(), files: self.files.iter().map(file).collect() }
    }

    fn file_mut(&mut self, id: u32) -> Option<&mut HeldFile> {
        self.files.iter_mut().find(|file| file.id == id)
    }
}

/// The most chats whose attachments are kept while another one is in the window: the one left first goes first.
const CHATS_HELD: usize = 12;

/// The file `id` of the box, or of one of the chats left since, which goes on its way all the same.
fn with_file<T>(shared: &Shared, id: u32, act: impl FnOnce(&mut HeldFile) -> T) -> Option<T> {
    if let Some(file) = shared.held.lock().unwrap().file_mut(id) {
        return Some(act(file));
    }
    let mut left = shared.held_for.lock().unwrap();
    left.iter_mut().find_map(|(_, held)| held.file_mut(id)).map(act)
}

/// What a box holds by one of its names is kept on this computer until it is sent or taken out.
fn keep(server: &str, names: &[String], holds: &KeptBox) {
    if let Some(boxes) = KeptBoxes::here() {
        boxes.keep(super::one_name(server), names, holds, super::now().max(0) as u64);
    }
}

/// Why a file kept with the box `name` is not in the folder of that box's chat; none when it is.
fn not_up(name: &str, file: &KeptFile) -> Option<&'static str> {
    if file.waits {
        Some(APP_CLOSED)
    } else {
        // A new chat's names; a chat's id and Workbench's boxes have none of them.
        name.starts_with(NEW_CHAT_KEY).then_some(OTHER_CHAT)
    }
}

/// The bytes of the light copies made, by what their pictures are kept by.
static WEIGHTS: LazyLock<Mutex<HashMap<String, u64>>> = LazyLock::new(Mutex::default);

fn weight(kept: &str, bytes: u64) -> u64 {
    WEIGHTS.lock().unwrap().get(kept).copied().unwrap_or(bytes)
}

/// A picture's light copy (`light_copy`), whose weight counts for it from now on.
pub(super) fn copy_of(data: &str) -> Option<Picture> {
    let copy = light_copy(data)?;
    WEIGHTS.lock().unwrap().insert(picture_id(data), copy.bytes);
    Some(copy)
}

/// Pictures too heavy for their box as they were picked, by the file to attach instead: the light copy, or the picture
/// itself where there is none.
static TRIED: LazyLock<Mutex<HashMap<PathBuf, PathBuf>>> = LazyLock::new(Mutex::default);

/// A file for a box: `path`, the picture made from it that goes as a picture (`goes`), and whether one may still be made.
struct Picked {
    path: PathBuf,
    goes: PathBuf,
    name: String,
    size: u64,
    /// What it weighs as a picture.
    weighs: u64,
    fresh: bool,
}

impl Picked {
    fn read(goes: PathBuf) -> Result<Picked, String> {
        let tried = TRIED.lock().unwrap().remove(&goes);
        let fresh = tried.is_none();
        let path = tried.unwrap_or_else(|| goes.clone());
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        let size = |path: &Path| std::fs::metadata(path).map_err(|error| format!("Could not attach {name}: {error}"));
        let meta = size(&path)?;
        if !meta.is_file() {
            return Err(format!("{name} is not attached: only files are, not folders."));
        }
        let weighs = size(&goes)?.len();
        Ok(Picked { size: meta.len(), path, goes, weighs, fresh, name })
    }

    /// The type it goes as, as a picture; none for any other file.
    fn picture(&self) -> Option<&'static str> {
        pictures::picture_type(&self.goes.to_string_lossy())
    }

    /// Whether to see first if its light copy fits where it does not.
    fn may_be_lighter(&self) -> bool {
        self.fresh && self.size <= MAX_FILE_BYTES && self.picture().is_some_and(pictures_ahead::copied)
    }
}

/// Makes a picture lighter, then has it attached again (`pictureReady`) to the box `key`, "" for the chat's.
fn make_lighter(qt: Qt, shared: &Arc<Shared>, key: String, picked: Picked) {
    let chat = open_name(shared);
    let shared = Arc::clone(shared);
    runtime().spawn_blocking(move || {
        let number = BOX_FILES.fetch_add(1, Ordering::SeqCst);
        let copy = std::fs::read(&picked.path).ok().and_then(|bytes| copy_of(&Picture::new("", &bytes).data));
        let bytes = copy.and_then(|copy| pictures::bytes_of(&copy.data));
        let file = bytes.and_then(|bytes| pasted_file(&format!("light-{number}"), "picture.webp", &bytes).ok());
        let goes = file.unwrap_or_else(|| picked.path.clone());
        TRIED.lock().unwrap().insert(goes.clone(), picked.path);
        let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
            if key.is_empty() && open_name(&shared) != chat {
                let words = format!("{} is not attached: its chat was left before it was ready.", picked.name);
                return session.set_chat_problem(QString::from(words.as_str()));
            }
            session.as_mut().picture_ready(QString::from(key.as_str()), QString::from(goes.to_string_lossy().as_ref()));
        });
    });
}

/// The chat in the window, by its name, which it has from its beginning.
fn open_name(shared: &Shared) -> Option<String> {
    shared.chat.lock().unwrap().as_ref().map(|chat| chat.name.clone())
}

/// A picture for a Workbench box: its bytes as the thread call takes them, its size for its marker, a thumbnail file, and
/// what it is kept by.
fn box_picture(name: String, picture: Picture) -> Value {
    let thumb = pictures::saved_url(&picture.mime, &picture.data).unwrap_or_default();
    let (width, height) = picture.size.map_or((Value::Null, Value::Null), |(width, height)| (json!(width), json!(height)));
    json!({
        "kept": KeptBoxes::here().map(|boxes| boxes.put(&picture.data)),
        "name": name,
        "mimeType": picture.mime,
        "data": picture.data,
        "bytes": picture.bytes,
        "width": width,
        "height": height,
        "thumb": thumb,
    })
}

/// The pictures of a Workbench post that did not go (omp's image blocks), as its box holds them again.
pub(super) fn box_pictures(images: &[Value]) -> String {
    let held = images.iter().enumerate().map(|(place, image)| {
        let mime = image["mimeType"].as_str().unwrap_or("image/png");
        box_picture(format!("image {}", place + 1), Picture::from_base64(mime, image["data"].as_str().unwrap_or_default()))
    });
    Value::Array(held.collect()).to_string()
}

/// Shows what the box holds now.
fn show(qt: &Qt) {
    let _ = qt.on_window(|session: Pin<&mut qobject::Session>| session.show_attachments());
}

/// What a file goes to: a chat by its id, or by its name until it has one.
#[derive(Clone)]
enum Into {
    Chat(String),
    New(String),
}

impl Into {
    /// The chat in the window.
    fn open(shared: &Shared) -> Into {
        let chat = shared.chat.lock().unwrap();
        match chat.as_ref() {
            Some(chat) if !chat.thread_id.is_empty() => Into::Chat(chat.thread_id.clone()),
            chat => Into::New(chat.map(|chat| chat.name.clone()).unwrap_or_default()),
        }
    }
}

/// The link and the chat's id once omp has started in it (a new chat names its thread a moment after it opens).
async fn chat_ready(shared: &Shared, into: &Into, cancelled: &AtomicBool) -> Result<(Arc<Connection>, String), String> {
    for _ in 0..600 {
        if cancelled.load(Ordering::SeqCst) {
            return Err(String::new());
        }
        let thread_id = match into {
            Into::Chat(id) => Some(id.clone()),
            Into::New(name) => {
                shared.chat.lock().unwrap().as_ref().filter(|chat| chat.name == *name).map(|chat| chat.thread_id.clone())
            }
        };
        match thread_id {
            None => return Err(OTHER_CHAT.into()),
            Some(id) if !id.is_empty() => {
                if let Some(connection) = shared.connection() {
                    return Ok((connection, id));
                }
            }
            Some(_) => {}
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err("the chat did not open.".into())
}

/// Uploads one file of the box into the chat's folder, under its name or `name (n).ext` beside a taken one (the folder's
/// names and the box's other files), showing its progress. One that does not get there stays in the box, with why.
async fn upload_file(qt: Qt, shared: Arc<Shared>, into: Into, id: u32, wanted: String, path: PathBuf, cancelled: Arc<AtomicBool>) {
    let size = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0).max(1);
    let server = shared.server.lock().unwrap().clone();
    let stop = || cancelled.load(Ordering::SeqCst);
    let call = |method: &'static str, args: Value| files_step(&shared, &server, method, args, stop);
    let result: Result<(String, String), String> = async {
        let (connection, thread_id) = chat_ready(&shared, &into, &cancelled).await?;
        // The chat may be left by now: a server that names the folder of any chat is asked that.
        let folder = if connection.has_capability("host.chat-folder") {
            chat_folder(&shared, &thread_id).await?
        } else {
            upload::local_folder(&connection, &thread_id).await?
        };
        let mut taken = upload::names(&call, &folder).await?;
        taken.extend(shared.held.lock().unwrap().files.iter().filter(|file| file.id != id).map(|file| file.name.clone()));
        let name = upload::free_name(&wanted, &taken);
        with_file(&shared, id, |file| file.name.clone_from(&name)).ok_or_else(String::new)?;
        show(&qt);
        let (progress_qt, progress_shared) = (qt.clone(), Arc::clone(&shared));
        upload::upload(
            &call,
            &folder,
            &name,
            &path,
            move |sent| {
                with_file(&progress_shared, id, |file| file.progress = Some(sent as f64 / size as f64));
                show(&progress_qt);
            },
            stop,
        )
        .await?;
        Ok((folder, name))
    }
    .await;
    match result {
        Ok((folder, name)) => {
            let there = with_file(&shared, id, |file| {
                file.progress = None;
                file.folder = Some(folder.clone());
            });
            // Taken out of the box while its last chunk went: it leaves the folder too.
            if let (None, Some(connection)) = (there, shared.connection()) {
                let _ = upload::trash(&connection, &folder, &name).await;
            }
        }
        Err(_) if stop() => {}
        Err(why) => {
            with_file(&shared, id, |file| {
                file.progress = None;
                file.failed = Some(why);
            });
        }
    }
    let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
        session.as_mut().show_attachments();
        session.keep_box_of(id);
    });
}

/// The name of a pasted picture's file: `name` with its type's ending.
fn picture_name(name: &str, mime: &str) -> String {
    let extension = match mime {
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "png",
    };
    format!("{name}.{extension}")
}

/// Writes what was pasted to a file of its own under the session's runtime folder (else the system's): a picture past a
/// message's limit, and a long text, go up as any file does. `number` keeps it apart from the others.
fn pasted_file(number: &str, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    let base = std::env::var_os("XDG_RUNTIME_DIR").filter(|dir| !dir.is_empty()).map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    let dir = base.join("omp-desktop").join("pasted").join(std::process::id().to_string()).join(number);
    std::fs::create_dir_all(&dir)?;
    let path = dir.join(name);
    std::fs::write(&path, bytes)?;
    Ok(path)
}

/// A file of a Workbench box on its way up (`attach_to_box`): the folder and the name it goes under once those are known,
/// and whether it was taken out again.
#[derive(Default)]
pub(super) struct GoingUp {
    place: Option<(String, String)>,
    cancelled: Arc<AtomicBool>,
}

/// The clipboard's text when a paste was told only its beginning: the file it becomes is written from it, as asking for 12 MB
/// a second time holds the window for 0.1 s.
static LONG_TEXT: Mutex<Option<String>> = Mutex::new(None);

/// The next such file's number, one count for every window: a box shows in more than one.
static BOX_FILES: AtomicI32 = AtomicI32::new(1);

/// The folder of a chat that need not be open here, omp's `local://`, made when it is missing (`host.chat-folder`).
pub(super) async fn chat_folder(shared: &Shared, chat: &str) -> Result<String, String> {
    let answer = ask(shared, "A1.pasteFileStore", "folder", json!({ "threadId": chat })).await.map_err(|error| error.to_string())?;
    answer["folder"].as_str().map(str::to_owned).ok_or_else(|| "The server named no folder for the chat.".to_owned())
}

/// Sends one file of a Workbench box up into the folder of the chat that gets its message, under its name or `name (n)`
/// beside a taken one, and tells its box how far it is (`boxFile`).
async fn send_up(qt: Qt, shared: Arc<Shared>, id: i32, chat: String, wanted: String, path: PathBuf, cancelled: Arc<AtomicBool>) {
    let size = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0).max(1);
    let tell = |change: Value| {
        let change = QString::from(change.to_string().as_str());
        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.box_file(id, change));
    };
    let server = shared.server.lock().unwrap().clone();
    let stop = || cancelled.load(Ordering::SeqCst);
    let call = |method: &'static str, args: Value| files_step(&shared, &server, method, args, stop);
    let sent = async {
        let folder = chat_folder(&shared, &chat).await?;
        let mut taken = upload::names(&call, &folder).await?;
        let name = {
            let mut going = shared.going_up.lock().unwrap();
            taken.extend(going.values().filter_map(|file| file.place.as_ref()).filter(|(into, _)| *into == folder).map(|(_, name)| name.clone()));
            let name = upload::free_name(&wanted, &taken);
            going.entry(id).or_default().place = Some((folder.clone(), name.clone()));
            name
        };
        tell(json!({ "name": name, "progress": 0 }));
        let progress = |sent: u64| tell(json!({ "progress": sent as f64 / size as f64 }));
        upload::upload(&call, &folder, &name, &path, progress, stop).await?;
        Ok::<_, String>((folder, name))
    }
    .await;
    shared.going_up.lock().unwrap().remove(&id);
    match sent {
        // Taken out of the box while its last chunk went: it leaves the folder too.
        Ok((folder, name)) if stop() => {
            if let Some(connection) = shared.connection() {
                let _ = upload::trash(&connection, &folder, &name).await;
            }
        }
        Ok((folder, _)) => tell(json!({ "progress": null, "folder": folder })),
        Err(_) if stop() => {}
        Err(why) => tell(json!({ "problem": why })),
    }
}

impl qobject::Session {
    /// Shows what the box holds (`attachments`).
    pub(super) fn show_attachments(self: Pin<&mut Self>) {
        let view = self.rust().shared.held.lock().unwrap().view();
        self.set_attachments(QString::from(view.as_str()));
    }

    /// Keeps what the box holds on this computer (`kept_boxes.rs`), after each change to it.
    fn keep_attachments(&self) {
        let holds = self.rust().shared.held.lock().unwrap().worth_keeping();
        let mut names = vec![self.box_key()];
        // As its text is: a new chat nothing was sent in is a new chat again after a start.
        names.extend(self.rust().shared.new_chat_draft.lock().unwrap().clone().filter(|name| *name != names[0]));
        keep(&self.server().to_string(), &names, &holds);
    }

    /// As `keep_attachments`, for the box the file `id` is in: the window's, or one of a chat left since.
    fn keep_box_of(&self, id: u32) {
        let shared = &self.rust().shared;
        if shared.held.lock().unwrap().file_mut(id).is_some() {
            return self.keep_attachments();
        }
        let mut left = shared.held_for.lock().unwrap();
        if let Some((key, held)) = left.iter_mut().find(|(_, held)| held.files.iter().any(|file| file.id == id)) {
            keep(&self.server().to_string(), &[key.clone()], &held.worth_keeping());
        }
    }

    /// The new chat has its id, and what its box holds is kept under that too.
    pub(super) fn keep_attachments_for_new_chat(&self) {
        if !self.rust().shared.held.lock().unwrap().worth_keeping().is_empty() {
            self.keep_attachments();
        }
    }

    /// Nothing is kept under a new chat's name any more: what is in the box belongs to the chat it began.
    pub(super) fn forget_new_chat_attachments(&self, name: &str) {
        keep(&self.server().to_string(), &[name.to_owned()], &KeptBox::default());
    }

    /// What the box holds is kept for the chat it was for (`key`), which is left: it is in the box again as that chat is
    /// (`take_attachments`). The text stayed with its "[Image #1]" and the pictures were gone (Dec 23). A file on its way
    /// goes on.
    pub(super) fn leave_attachments(self: Pin<&mut Self>, key: String) {
        {
            let shared = &self.rust().shared;
            let mut held = shared.held.lock().unwrap();
            let last_id = held.last_id;
            let left = std::mem::replace(&mut *held, Held { last_id, ..Held::default() });
            let mut kept = shared.held_for.lock().unwrap();
            kept.retain(|(chat, _)| *chat != key);
            if !left.pictures.is_empty() || !left.files.is_empty() {
                kept.push((key, left));
            }
            let over = kept.len().saturating_sub(CHATS_HELD);
            kept.drain(..over);
        }
        self.show_attachments();
    }

    /// The box is this chat's now: what it held for it is in it again, also after a start.
    pub(super) fn take_attachments(self: Pin<&mut Self>, key: &str) {
        {
            let shared = &self.rust().shared;
            let mut kept = shared.held_for.lock().unwrap();
            let Some(at) = kept.iter().position(|(chat, _)| chat == key) else {
                drop(kept);
                return self.take_kept(key);
            };
            let (_, back) = kept.remove(at);
            let mut held = shared.held.lock().unwrap();
            let last_id = held.last_id.max(back.last_id);
            held.pictures.extend(back.pictures);
            held.files.extend(back.files);
            held.last_id = last_id;
        }
        self.show_attachments();
    }

    fn take_kept(self: Pin<&mut Self>, key: &str) {
        let boxes = KeptBoxes::here();
        let Some((back, data)) = boxes.and_then(|boxes| boxes.load(super::one_name(&self.server().to_string()), key)) else { return };
        {
            let shared = &self.rust().shared;
            let mut held = shared.held.lock().unwrap();
            for (picture, data) in back.pictures.into_iter().zip(data) {
                start_picture(shared, &picture.mime, &data);
                held.add_picture(picture.name, Picture::from_base64(&picture.mime, &data));
            }
            for file in back.files {
                let failed = not_up(key, &file).map(str::to_owned);
                let id = held.new_id();
                held.files.push(HeldFile {
                    id,
                    name: file.name,
                    size: file.size,
                    progress: None,
                    own: file.own,
                    folder: file.folder.filter(|_| failed.is_none()),
                    path: file.path.map(PathBuf::from),
                    failed,
                    cancelled: Arc::default(),
                });
            }
        }
        self.show_attachments();
    }

    /// Sends a file of the box that did not get up once more.
    pub fn send_attachment_again(self: Pin<&mut Self>, id: i32) {
        let id = id as u32;
        let shared = Arc::clone(&self.rust().shared);
        let going = with_file(&shared, id, |file| {
            let path = file.path.clone().filter(|_| file.failed.is_some())?;
            file.failed = None;
            file.progress = Some(0.0);
            file.cancelled = Arc::default();
            Some((path, Arc::clone(&file.cancelled)))
        });
        let Some((path, cancelled)) = going.flatten() else { return };
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        let into = Into::open(&shared);
        runtime().spawn(upload_file(self.qt_thread(), shared, into, id, name, path, cancelled));
        self.show_attachments();
    }

    /// The attachments `ids` went with a message: they leave the box (their files stay in the chat's folder).
    pub(super) fn let_go_of(self: Pin<&mut Self>, ids: &[u32]) {
        if ids.is_empty() {
            return;
        }
        {
            let shared = &self.rust().shared;
            let mut held = shared.held.lock().unwrap();
            for out in held.pictures.extract_if(.., |picture| ids.contains(&picture.id)) {
                // One whose marker was deleted did not go with the message.
                pictures_ahead(&shared.server.lock().unwrap()).take_out(&out.picture.data);
            }
            held.files.retain(|file| !ids.contains(&file.id));
        }
        self.keep_attachments();
        self.show_attachments();
    }

    pub fn attach_paths(self: Pin<&mut Self>, paths: &QString) -> QString {
        let paths: Vec<String> = serde_json::from_str(&paths.to_string()).unwrap_or_default();
        let answer = self.attach(paths.into_iter().map(PathBuf::from).collect());
        QString::from(answer.as_str())
    }

    /// Takes files: a picture omp's models read goes with the message while the message's pictures stay within the
    /// limit; any other file, and a picture past it, uploads into the chat's folder (a new chat opens for it when none
    /// is open); a file past the server's limit is left out.
    fn attach(mut self: Pin<&mut Self>, paths: Vec<PathBuf>) -> String {
        let shared = Arc::clone(&self.rust().shared);
        let mut added = Vec::new();
        let mut too_large = Vec::new();
        let mut uploads = Vec::new();
        let mut problem = String::new();
        let mut sorted = Vec::new();
        {
            let mut picture_bytes = shared.held.lock().unwrap().picture_bytes();
            for path in paths {
                let picked = match Picked::read(path) {
                    Ok(picked) => picked,
                    Err(why) => {
                        problem = why;
                        continue;
                    }
                };
                let picture = picked.picture().filter(|_| picture_bytes + picked.weighs <= MAX_IMAGE_BYTES);
                if picture.is_some() {
                    picture_bytes += picked.weighs;
                } else if picked.may_be_lighter() {
                    make_lighter(self.qt_thread(), &shared, String::new(), picked);
                    continue;
                } else if picked.size > MAX_FILE_BYTES {
                    too_large.push(json!({ "name": picked.name, "size": picked.size }));
                    continue;
                }
                sorted.push((picked, picture));
            }
        }
        // A file goes to a chat's folder: with no chat open, the new chat the message will start opens now.
        if sorted.iter().any(|(_, picture)| picture.is_none()) && shared.chat.lock().unwrap().is_none() {
            self.as_mut().new_chat();
        }
        {
            let mut held = shared.held.lock().unwrap();
            for (Picked { path, goes, name, size, .. }, picture) in sorted {
                match picture {
                    Some(mime) => match std::fs::read(&goes) {
                        Ok(bytes) => {
                            let picture = Picture::new(mime, &bytes);
                            start_picture(&shared, mime, &picture.data);
                            added.push(held.add_picture(name, picture));
                        }
                        Err(error) => problem = format!("Could not attach {name}: {error}"),
                    },
                    None => {
                        let id = held.new_id();
                        let cancelled = Arc::new(AtomicBool::new(false));
                        held.files.push(HeldFile {
                            id,
                            name: name.clone(),
                            size: upload::size_text(size),
                            progress: Some(0.0),
                            own: true,
                            folder: None,
                            path: Some(path.clone()),
                            failed: None,
                            cancelled: Arc::clone(&cancelled),
                        });
                        uploads.push((id, name, path, cancelled));
                    }
                }
            }
        }
        let qt = self.qt_thread();
        let into = Into::open(&shared);
        for (id, name, path, cancelled) in uploads {
            runtime().spawn(upload_file(qt.clone(), Arc::clone(&shared), into.clone(), id, name, path, cancelled));
        }
        self.keep_attachments();
        self.as_mut().set_chat_problem(QString::from(problem.as_str()));
        self.show_attachments();
        json!({ "added": added, "tooLarge": too_large }).to_string()
    }

    pub fn paste_picture(mut self: Pin<&mut Self>) -> QString {
        let mut mime = String::new();
        let bytes = clipboard::clipboard_picture(&mut mime);
        if bytes.is_empty() {
            return QString::default();
        }
        let number = {
            let mut held = self.rust().shared.held.lock().unwrap();
            held.pasted += 1;
            held.pasted
        };
        match pasted_file(&number.to_string(), &picture_name(&format!("Pasted image {number}"), &mime), bytes.as_bytes()) {
            Ok(path) => QString::from(self.attach(vec![path]).as_str()),
            Err(error) => {
                self.as_mut().set_chat_problem(QString::from(format!("Could not paste the picture: {error}").as_str()));
                QString::default()
            }
        }
    }

    pub fn pasted_text_file(&self) -> QString {
        let number = BOX_FILES.fetch_add(1, Ordering::SeqCst);
        let text = LONG_TEXT.lock().unwrap().take().unwrap_or_else(clipboard::clipboard_text);
        let path = pasted_file(&format!("text-{number}"), "pasted-text.txt", text.as_bytes());
        path.map(|path| QString::from(path.to_string_lossy().as_ref())).unwrap_or_default()
    }

    pub fn clipboard_files(&self, most: i32) -> QString {
        let text = clipboard::clipboard_text();
        let end = text.char_indices().nth(usize::try_from(most).unwrap_or(0)).map(|(end, _)| end);
        let found = json!({ "uriList": clipboard::clipboard_uri_list(), "text": &text[..end.unwrap_or(text.len())] });
        *LONG_TEXT.lock().unwrap() = end.map(|_| text);
        QString::from(found.to_string().as_str())
    }

    pub fn saved_picture(&self, url: &QString) -> QString {
        let url = url.to_string();
        let parts = url.strip_prefix("data:").and_then(|rest| rest.split_once(";base64,"));
        let saved = parts.and_then(|(mime, data)| pictures::saved_url(mime, data));
        QString::from(saved.unwrap_or(url).as_str())
    }

    pub fn picture_weight(&self, kept: &QString, bytes: f64) -> f64 {
        weight(&kept.to_string(), bytes as u64) as f64
    }

    /// Files for the Workbench box `key`, after the `held` pictures of `held_bytes` it has: the pictures its message takes go with
    /// it, any other file goes up into the folder of `chat`, which gets the message (none does with no chat). JSON `{added,
    /// files, tooLarge, problem}`: a picture is `{name, mimeType, data, bytes, width, height, thumb}`, a file `{id, name,
    /// size}`, whose way up `boxFile` tells.
    pub fn attach_to_box(self: Pin<&mut Self>, key: &QString, chat: &QString, paths: &QString, held: i32, held_bytes: f64) -> QString {
        let paths: Vec<String> = serde_json::from_str(&paths.to_string()).unwrap_or_default();
        self.take_for_box(&key.to_string(), &chat.to_string(), paths.into_iter().map(PathBuf::from).collect(), held, held_bytes)
    }

    fn take_for_box(self: Pin<&mut Self>, key: &str, chat: &str, paths: Vec<PathBuf>, held: i32, held_bytes: f64) -> QString {
        let shared = Arc::clone(&self.rust().shared);
        let mut count = usize::try_from(held).unwrap_or(0);
        let mut bytes = held_bytes.max(0.0) as u64;
        let (mut added, mut files, mut too_large) = (Vec::new(), Vec::new(), Vec::new());
        let mut problem = String::new();
        for path in paths {
            let picked = match Picked::read(path) {
                Ok(picked) => picked,
                Err(why) => {
                    problem = why;
                    continue;
                }
            };
            let taken = match picked.picture() {
                Some(mime) => pictures::thread_picture(&picked.name, picked.weighs, count, bytes).map(|_| mime),
                None => pictures::thread_picture(&picked.name, picked.size, count, bytes),
            };
            if taken.is_err() && count < THREAD_PICTURES_MAX && picked.may_be_lighter() {
                make_lighter(self.qt_thread(), &shared, key.to_owned(), picked);
                continue;
            }
            let Picked { path, goes, name, size, weighs, .. } = picked;
            match taken {
                Ok(mime) => match std::fs::read(&goes) {
                    Ok(read) => {
                        let picture = Picture::new(mime, &read);
                        start_picture(&shared, mime, &picture.data);
                        added.push(box_picture(name, picture));
                        count += 1;
                        bytes += weighs;
                    }
                    Err(error) => problem = format!("Could not attach {name}: {error}"),
                },
                Err(why) if chat.is_empty() => problem = why,
                Err(_) if size > MAX_FILE_BYTES => too_large.push(json!({ "name": name, "size": size })),
                Err(_) => {
                    let id = BOX_FILES.fetch_add(1, Ordering::SeqCst);
                    let going = GoingUp::default();
                    let cancelled = Arc::clone(&going.cancelled);
                    shared.going_up.lock().unwrap().insert(id, going);
                    files.push(json!({ "id": id, "name": name, "size": upload::size_text(size), "path": path }));
                    runtime().spawn(send_up(self.qt_thread(), Arc::clone(&shared), id, chat.to_owned(), name, path, cancelled));
                }
            }
        }
        let answer = json!({ "added": added, "files": files, "tooLarge": too_large, "problem": problem });
        QString::from(answer.to_string().as_str())
    }

    /// The picture copied to the clipboard, for a Workbench box (as `attachToBox` answers); empty when none was copied.
    pub fn paste_to_box(self: Pin<&mut Self>, key: &QString, chat: &QString, held: i32, held_bytes: f64) -> QString {
        let mut mime = String::new();
        let bytes = clipboard::clipboard_picture(&mut mime);
        if bytes.is_empty() {
            return QString::default();
        }
        let number = BOX_FILES.fetch_add(1, Ordering::SeqCst);
        match pasted_file(&format!("box-{number}"), &picture_name("Pasted image", &mime), bytes.as_bytes()) {
            Ok(path) => self.take_for_box(&key.to_string(), &chat.to_string(), vec![path], held, held_bytes),
            Err(error) => {
                let problem = format!("Could not paste the picture: {error}");
                QString::from(json!({ "added": [], "files": [], "tooLarge": [], "problem": problem }).to_string().as_str())
            }
        }
    }

    /// A file taken out of a Workbench box before it was sent: its way up stops, and one that is up leaves the folder.
    pub fn drop_box_file(&self, id: i32, folder: &QString, name: &QString) {
        let shared = &self.rust().shared;
        if let Some(going) = shared.going_up.lock().unwrap().get(&id) {
            going.cancelled.store(true, Ordering::SeqCst);
            return;
        }
        let (folder, name) = (folder.to_string(), name.to_string());
        let Some(connection) = shared.connection().filter(|_| !folder.is_empty()) else { return };
        runtime().spawn(async move {
            let _ = upload::trash(&connection, &folder, &name).await;
        });
    }

    pub fn send_box_file_again(self: Pin<&mut Self>, id: i32, chat: &QString, path: &QString) {
        let shared = Arc::clone(&self.rust().shared);
        let path = PathBuf::from(path.to_string());
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        let going = GoingUp::default();
        let cancelled = Arc::clone(&going.cancelled);
        shared.going_up.lock().unwrap().insert(id, going);
        runtime().spawn(send_up(self.qt_thread(), shared, id, chat.to_string(), name, path, cancelled));
    }

    /// Keeps what a Workbench box holds, its pictures by what they are kept by already (`box_picture`).
    pub fn keep_box_attachments(&self, key: &QString, holds: &QString) {
        let holds: Value = serde_json::from_str(&holds.to_string()).unwrap_or_default();
        let text = |one: &Value, key: &str| one[key].as_str().filter(|text| !text.is_empty()).map(str::to_owned);
        let all = |key: &str| holds[key].as_array().into_iter().flatten();
        let pictures = all("pictures").filter_map(|one| {
            Some(KeptPicture { id: text(one, "kept")?, name: text(one, "name")?, mime: text(one, "mimeType")?, bytes: one["bytes"].as_u64()? })
        });
        let files = all("files").filter_map(|one| {
            let folder = text(one, "folder");
            Some(KeptFile {
                name: text(one, "name")?,
                size: text(one, "size").unwrap_or_default(),
                own: folder.is_some(),
                folder,
                path: text(one, "path"),
                waits: one["waits"] == true,
            })
        });
        let holds = KeptBox { pictures: pictures.collect(), files: files.collect() };
        keep(&self.server().to_string(), &[format!("work:{key}")], &holds);
    }

    /// What was kept of a Workbench box, as `Boxes.qml` holds it (JSON `{pictures, files}`); empty for nothing.
    pub fn kept_box_attachments(&self, key: &QString) -> QString {
        let name = format!("work:{key}");
        let boxes = KeptBoxes::here();
        let Some((back, data)) = boxes.and_then(|boxes| boxes.load(super::one_name(&self.server().to_string()), &name)) else {
            return QString::default();
        };
        let pictures = back.pictures.into_iter().zip(data).map(|(picture, data)| {
            start_picture(&self.rust().shared, &picture.mime, &data);
            box_picture(picture.name, Picture::from_base64(&picture.mime, &data))
        });
        let files = back.files.iter().map(|file| {
            let path = file.path.as_deref().filter(|path| Path::new(path).exists());
            json!({
                "id": BOX_FILES.fetch_add(1, Ordering::SeqCst), "name": file.name, "size": file.size, "progress": null,
                "folder": file.folder.as_deref().unwrap_or_default(), "path": path, "failed": not_up(&name, file), "by": null,
            })
        });
        let back = json!({ "pictures": pictures.collect::<Vec<_>>(), "files": files.collect::<Vec<_>>() });
        QString::from(back.to_string().as_str())
    }

    pub fn drop_box_picture(&self, data: &QString) {
        let server = self.rust().shared.server.lock().unwrap().clone();
        pictures_ahead(&server).take_out(&data.to_string());
    }

    pub fn remove_attachment(self: Pin<&mut Self>, id: i32) {
        let id = id as u32;
        let shared = Arc::clone(&self.rust().shared);
        let gone = {
            let mut held = shared.held.lock().unwrap();
            for out in held.pictures.extract_if(.., |picture| picture.id == id) {
                pictures_ahead(&shared.server.lock().unwrap()).take_out(&out.picture.data);
            }
            let at = held.files.iter().position(|file| file.id == id);
            at.map(|at| held.files.remove(at))
        };
        if let Some(file) = gone {
            file.cancelled.store(true, Ordering::SeqCst);
            if let (true, None, Some(folder)) = (file.own, file.progress, file.folder) {
                if let Some(connection) = shared.connection() {
                    runtime().spawn(async move {
                        let _ = upload::trash(&connection, &folder, &file.name).await;
                    });
                }
            }
        }
        self.keep_attachments();
        self.show_attachments();
    }

    pub fn send_with(self: Pin<&mut Self>, text: &QString, keep: &QString, follow_up: bool) {
        let keep: Vec<usize> = serde_json::from_str(&keep.to_string()).unwrap_or_default();
        let (images, sent) = {
            let held = self.rust().shared.held.lock().unwrap();
            let images: Vec<Value> = keep.iter().filter_map(|&place| held.pictures.get(place)).map(|held| held.picture.block()).collect();
            // Everything the box held goes: a picture the text no longer names is dropped, as the web box drops it.
            let sent: Vec<u32> = held.pictures.iter().map(|held| held.id).chain(held.files.iter().map(|held| held.id)).collect();
            (images, sent)
        };
        self.send_message(text.to_string(), images, sent, follow_up);
    }

    pub fn hold_pictures(self: Pin<&mut Self>, images: &QString) -> QString {
        let images: Vec<Value> = serde_json::from_str(&images.to_string()).unwrap_or_default();
        let places: Vec<usize> = {
            let mut held = self.rust().shared.held.lock().unwrap();
            images
                .iter()
                .map(|image| {
                    let data = image["data"].as_str().unwrap_or_default();
                    if let Some(at) = held.pictures.iter().position(|held| held.picture.data == data) {
                        return at + 1;
                    }
                    let mime = image["mimeType"].as_str().unwrap_or("image/png");
                    let name = format!("image {}", held.pictures.len() + 1);
                    start_picture(&self.rust().shared, mime, data);
                    held.add_picture(name, Picture::from_base64(mime, data));
                    held.pictures.len()
                })
                .collect()
        };
        self.keep_attachments();
        self.show_attachments();
        QString::from(json!(places).to_string().as_str())
    }

    pub fn hold_files(self: Pin<&mut Self>, files: &QString) {
        let files: Vec<Value> = serde_json::from_str(&files.to_string()).unwrap_or_default();
        {
            let mut held = self.rust().shared.held.lock().unwrap();
            for file in files {
                let name = file["name"].as_str().unwrap_or_default().to_owned();
                if name.is_empty() || held.files.iter().any(|held| held.name == name) {
                    continue;
                }
                let id = held.new_id();
                let size = file["size"].as_str().unwrap_or_default().to_owned();
                held.files.push(HeldFile {
                    id,
                    name,
                    size,
                    progress: None,
                    own: false,
                    folder: None,
                    path: None,
                    failed: None,
                    cancelled: Arc::default(),
                });
            }
        }
        self.keep_attachments();
        self.show_attachments();
    }

    pub fn restored_text(&self, texts: &QString, current: &QString) -> QString {
        let texts: Vec<String> = serde_json::from_str(&texts.to_string()).unwrap_or_default();
        let messages: Vec<Value> = texts.into_iter().map(|text| json!({ "text": text })).collect();
        QString::from(asks::restored_text(&messages, &current.to_string()).as_str())
    }
}
