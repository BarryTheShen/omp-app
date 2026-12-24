//! The message box's attachments, as the web box keeps them (`apps/ui/src/chat/Composer.tsx`): pictures that go with
//! the next message, each named in its text by its marker, and any other file uploaded into the chat's own folder as it
//! is attached, then named in a paragraph after the text. The rules for the text (markers, the paragraph, a paste of
//! copied files) are QML's `attach.mjs`, held to the web's; this keeps what the box holds and moves the bytes.

use super::{apply_chat, ask, pictures_ahead, qobject, start_picture, ChatChange, OnWindow, Qt, Shared};
use crate::clipboard::ffi as clipboard;
use crate::runtime::runtime;
use core::pin::Pin;
use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::QString;
use omp_core::asks;
use omp_core::client::Connection;
use omp_core::pictures::{self, Picture, MAX_FILE_BYTES, MAX_IMAGE_BYTES};
use omp_core::upload;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// A picture in the box: omp's image block, and its cache file for the chip.
struct HeldPicture {
    id: u32,
    name: String,
    picture: Picture,
    thumb: String,
}

/// A file in the box: in the chat's folder (`progress` None) or on its way there.
struct HeldFile {
    id: u32,
    name: String,
    size: String,
    progress: Option<f64>,
    /// Uploaded from this box and not sent: taking it out of the box takes it out of the folder too.
    own: bool,
    /// The chat's folder it went to, once uploaded.
    folder: Option<String>,
    cancelled: Arc<AtomicBool>,
}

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
        self.pictures.iter().map(|held| held.picture.bytes).sum()
    }

    fn view(&self) -> String {
        let pictures: Vec<Value> =
            self.pictures.iter().map(|held| json!({ "id": held.id, "name": held.name, "thumb": held.thumb })).collect();
        let files: Vec<Value> = self
            .files
            .iter()
            .map(|held| json!({ "id": held.id, "name": held.name, "size": held.size, "progress": held.progress, "own": held.own }))
            .collect();
        json!({ "pictures": pictures, "files": files }).to_string()
    }

    /// Adds a picture; answers its number and size, for its marker.
    fn add_picture(&mut self, name: String, picture: Picture) -> Value {
        let thumb = pictures::saved_url(&picture.mime, &picture.data).unwrap_or_default();
        let size = picture.size.map(|(width, height)| json!({ "width": width, "height": height }));
        let id = self.new_id();
        self.pictures.push(HeldPicture { id, name, picture, thumb });
        json!({ "n": self.pictures.len(), "size": size })
    }

    fn file_mut(&mut self, id: u32) -> Option<&mut HeldFile> {
        self.files.iter_mut().find(|file| file.id == id)
    }
}

/// The most chats whose attachments are kept while another one is in the window: the one left first goes first.
const CHATS_HELD: usize = 12;

/// A picture for a Workbench box: its bytes as the thread call takes them, its size for its marker, a thumbnail file.
fn box_picture(name: String, picture: Picture) -> Value {
    let thumb = pictures::saved_url(&picture.mime, &picture.data).unwrap_or_default();
    let (width, height) = picture.size.map_or((Value::Null, Value::Null), |(width, height)| (json!(width), json!(height)));
    json!({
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

/// The open chat's link and id once omp has started in it (a new chat names its thread a moment after it opens).
async fn chat_ready(shared: &Shared, cancelled: &AtomicBool) -> Result<(Arc<Connection>, String), String> {
    for _ in 0..600 {
        if cancelled.load(Ordering::SeqCst) {
            return Err(String::new());
        }
        let thread_id = shared.chat.lock().unwrap().as_ref().map(|chat| chat.thread_id.clone());
        match thread_id {
            None => return Err("no chat is open.".into()),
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
/// names and the box's other files), showing its progress; a failure takes it out of the box and says why.
async fn upload_file(qt: Qt, shared: Arc<Shared>, chats: Arc<std::sync::atomic::AtomicU64>, id: u32, wanted: String, path: PathBuf, cancelled: Arc<AtomicBool>) {
    let size = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0).max(1);
    let result: Result<(Arc<Connection>, String, String), String> = async {
        let (connection, thread_id) = chat_ready(&shared, &cancelled).await?;
        let folder = upload::local_folder(&connection, &thread_id).await?;
        let mut taken = upload::names(&connection, &folder).await?;
        let name = {
            let mut held = shared.held.lock().unwrap();
            taken.extend(held.files.iter().filter(|file| file.id != id).map(|file| file.name.clone()));
            let name = upload::free_name(&wanted, &taken);
            let Some(file) = held.file_mut(id) else { return Err(String::new()) };
            file.name = name.clone();
            name
        };
        show(&qt);
        let (progress_qt, progress_shared) = (qt.clone(), Arc::clone(&shared));
        upload::upload(
            &connection,
            &folder,
            &name,
            &path,
            move |sent| {
                if let Some(file) = progress_shared.held.lock().unwrap().file_mut(id) {
                    file.progress = Some(sent as f64 / size as f64);
                }
                show(&progress_qt);
            },
            || cancelled.load(Ordering::SeqCst),
        )
        .await?;
        Ok((connection, folder, name))
    }
    .await;
    match result {
        Ok((connection, folder, name)) => {
            let kept = {
                let mut held = shared.held.lock().unwrap();
                match held.file_mut(id) {
                    Some(file) => {
                        file.progress = None;
                        file.folder = Some(folder.clone());
                        true
                    }
                    None => false,
                }
            };
            // Taken out of the box while its last chunk went: it leaves the folder too.
            if !kept {
                let _ = upload::trash(&connection, &folder, &name).await;
            }
            show(&qt);
        }
        Err(why) => {
            let shown = {
                let mut held = shared.held.lock().unwrap();
                let shown = held.file_mut(id).map(|file| file.name.clone());
                held.files.retain(|file| file.id != id);
                shown
            };
            show(&qt);
            if let (Some(name), false) = (shown, why.is_empty() || cancelled.load(Ordering::SeqCst)) {
                let mine = chats.load(Ordering::SeqCst);
                apply_chat(&qt, &chats, mine, vec![ChatChange::Problem(format!("Could not upload {name}: {why}"))]);
            }
        }
    }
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
    let sent = async {
        let folder = chat_folder(&shared, &chat).await?;
        let connection = shared.connection().ok_or_else(|| "Not connected to the server.".to_owned())?;
        let mut taken = upload::names(&connection, &folder).await?;
        let name = {
            let mut going = shared.going_up.lock().unwrap();
            taken.extend(going.values().filter_map(|file| file.place.as_ref()).filter(|(into, _)| *into == folder).map(|(_, name)| name.clone()));
            let name = upload::free_name(&wanted, &taken);
            going.entry(id).or_default().place = Some((folder.clone(), name.clone()));
            name
        };
        tell(json!({ "name": name, "progress": 0 }));
        let progress = |sent: u64| tell(json!({ "progress": sent as f64 / size as f64 }));
        upload::upload(&connection, &folder, &name, &path, progress, || cancelled.load(Ordering::SeqCst)).await?;
        Ok::<_, String>((connection, folder, name))
    }
    .await;
    shared.going_up.lock().unwrap().remove(&id);
    match sent {
        // Taken out of the box while its last chunk went: it leaves the folder too.
        Ok((connection, folder, name)) if cancelled.load(Ordering::SeqCst) => {
            let _ = upload::trash(&connection, &folder, &name).await;
        }
        Ok((_, folder, _)) => tell(json!({ "progress": null, "folder": folder })),
        Err(_) if cancelled.load(Ordering::SeqCst) => {}
        Err(why) => tell(json!({ "problem": why })),
    }
}

impl qobject::Session {
    /// Shows what the box holds (`attachments`).
    pub(super) fn show_attachments(self: Pin<&mut Self>) {
        let view = self.rust().shared.held.lock().unwrap().view();
        self.set_attachments(QString::from(view.as_str()));
    }

    /// What the box holds is kept for the chat it was for (`key`), which is left: it is in the box again as that chat is
    /// (`take_attachments`). The text stayed with its "[Image #1]" and the pictures were gone (Dec 23). An upload still
    /// under way stops.
    pub(super) fn leave_attachments(self: Pin<&mut Self>, key: String) {
        {
            let shared = &self.rust().shared;
            let mut held = shared.held.lock().unwrap();
            for file in &held.files {
                file.cancelled.store(true, Ordering::SeqCst);
            }
            let last_id = held.last_id;
            let mut left = std::mem::replace(&mut *held, Held { last_id, ..Held::default() });
            left.files.retain(|file| file.progress.is_none());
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

    /// The box is this chat's now: what it held for it is in it again.
    pub(super) fn take_attachments(self: Pin<&mut Self>, key: &str) {
        {
            let shared = &self.rust().shared;
            let mut kept = shared.held_for.lock().unwrap();
            let Some(at) = kept.iter().position(|(chat, _)| chat == key) else { return };
            let (_, back) = kept.remove(at);
            let mut held = shared.held.lock().unwrap();
            let last_id = held.last_id.max(back.last_id);
            held.pictures.extend(back.pictures);
            held.files.extend(back.files);
            held.last_id = last_id;
        }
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
            let held = shared.held.lock().unwrap();
            let mut picture_bytes = held.picture_bytes();
            for path in paths {
                let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
                let size = match std::fs::metadata(&path) {
                    Ok(meta) if meta.is_file() => meta.len(),
                    Ok(_) => {
                        problem = format!("{name} is not attached: only files are, not folders.");
                        continue;
                    }
                    Err(error) => {
                        problem = format!("Could not attach {name}: {error}");
                        continue;
                    }
                };
                let picture = pictures::picture_type(&name).filter(|_| picture_bytes + size <= MAX_IMAGE_BYTES);
                if picture.is_some() {
                    picture_bytes += size;
                } else if size > MAX_FILE_BYTES {
                    too_large.push(json!({ "name": name, "size": size }));
                    continue;
                }
                sorted.push((path, name, size, picture));
            }
        }
        // A file goes to a chat's folder: with no chat open, the new chat the message will start opens now.
        if sorted.iter().any(|(_, _, _, picture)| picture.is_none()) && shared.chat.lock().unwrap().is_none() {
            self.as_mut().new_chat();
        }
        {
            let mut held = shared.held.lock().unwrap();
            for (path, name, size, picture) in sorted {
                match picture {
                    Some(mime) => match std::fs::read(&path) {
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
                            cancelled: Arc::clone(&cancelled),
                        });
                        uploads.push((id, name, path, cancelled));
                    }
                }
            }
        }
        let qt = self.qt_thread();
        let chats = Arc::clone(&self.rust().chat_generation);
        for (id, name, path, cancelled) in uploads {
            runtime().spawn(upload_file(qt.clone(), Arc::clone(&shared), Arc::clone(&chats), id, name, path, cancelled));
        }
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
        match pasted_file(&number.to_string(), &picture_name(&format!("Pasted image {number}"), &mime), &bytes) {
            Ok(path) => QString::from(self.attach(vec![path]).as_str()),
            Err(error) => {
                self.as_mut().set_chat_problem(QString::from(format!("Could not paste the picture: {error}").as_str()));
                QString::default()
            }
        }
    }

    pub fn pasted_text_file(&self) -> QString {
        let number = BOX_FILES.fetch_add(1, Ordering::SeqCst);
        let path = pasted_file(&format!("text-{number}"), "pasted-text.txt", clipboard::clipboard_text().as_bytes());
        path.map(|path| QString::from(path.to_string_lossy().as_ref())).unwrap_or_default()
    }

    pub fn clipboard_files(&self) -> QString {
        let found = json!({ "uriList": clipboard::clipboard_uri_list(), "text": clipboard::clipboard_text() });
        QString::from(found.to_string().as_str())
    }

    pub fn saved_picture(&self, url: &QString) -> QString {
        let url = url.to_string();
        let parts = url.strip_prefix("data:").and_then(|rest| rest.split_once(";base64,"));
        let saved = parts.and_then(|(mime, data)| pictures::saved_url(mime, data));
        QString::from(saved.unwrap_or(url).as_str())
    }

    /// Files for a Workbench box, after the `held` pictures of `held_bytes` it has: the pictures its message takes go with
    /// it, any other file goes up into the folder of `chat`, which gets the message (none does with no chat). JSON `{added,
    /// files, tooLarge, problem}`: a picture is `{name, mimeType, data, bytes, width, height, thumb}`, a file `{id, name,
    /// size}`, whose way up `boxFile` tells.
    pub fn attach_to_box(self: Pin<&mut Self>, chat: &QString, paths: &QString, held: i32, held_bytes: f64) -> QString {
        let paths: Vec<String> = serde_json::from_str(&paths.to_string()).unwrap_or_default();
        self.take_for_box(&chat.to_string(), paths.into_iter().map(PathBuf::from).collect(), held, held_bytes)
    }

    fn take_for_box(self: Pin<&mut Self>, chat: &str, paths: Vec<PathBuf>, held: i32, held_bytes: f64) -> QString {
        let shared = Arc::clone(&self.rust().shared);
        let mut count = usize::try_from(held).unwrap_or(0);
        let mut bytes = held_bytes.max(0.0) as u64;
        let (mut added, mut files, mut too_large) = (Vec::new(), Vec::new(), Vec::new());
        let mut problem = String::new();
        for path in paths {
            let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
            let size = match std::fs::metadata(&path) {
                Ok(meta) if meta.is_file() => meta.len(),
                Ok(_) => {
                    problem = format!("{name} is not attached: only files are, not folders.");
                    continue;
                }
                Err(error) => {
                    problem = format!("Could not attach {name}: {error}");
                    continue;
                }
            };
            match pictures::thread_picture(&name, size, count, bytes) {
                Ok(mime) => match std::fs::read(&path) {
                    Ok(read) => {
                        let picture = Picture::new(mime, &read);
                        start_picture(&shared, mime, &picture.data);
                        added.push(box_picture(name, picture));
                        count += 1;
                        bytes += size;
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
                    files.push(json!({ "id": id, "name": name, "size": upload::size_text(size) }));
                    runtime().spawn(send_up(self.qt_thread(), Arc::clone(&shared), id, chat.to_owned(), name, path, cancelled));
                }
            }
        }
        let answer = json!({ "added": added, "files": files, "tooLarge": too_large, "problem": problem });
        QString::from(answer.to_string().as_str())
    }

    /// The picture copied to the clipboard, for a Workbench box (as `attachToBox` answers); empty when none was copied.
    pub fn paste_to_box(self: Pin<&mut Self>, chat: &QString, held: i32, held_bytes: f64) -> QString {
        let mut mime = String::new();
        let bytes = clipboard::clipboard_picture(&mut mime);
        if bytes.is_empty() {
            return QString::default();
        }
        let number = BOX_FILES.fetch_add(1, Ordering::SeqCst);
        match pasted_file(&format!("box-{number}"), &picture_name("Pasted image", &mime), &bytes) {
            Ok(path) => self.take_for_box(&chat.to_string(), vec![path], held, held_bytes),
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
                    cancelled: Arc::new(AtomicBool::new(false)),
                });
            }
        }
        self.show_attachments();
    }

    pub fn restored_text(&self, texts: &QString, current: &QString) -> QString {
        let texts: Vec<String> = serde_json::from_str(&texts.to_string()).unwrap_or_default();
        let messages: Vec<Value> = texts.into_iter().map(|text| json!({ "text": text })).collect();
        QString::from(asks::restored_text(&messages, &current.to_string()).as_str())
    }
}
