//! A file attached to a message goes into the chat's own folder on the server, omp's `local://`, as the web box sends
//! it (`apps/ui/src/chat/controller.ts` `uploadAttachment`, `panels/files/transfer.ts` `uploadChunks`): under its own
//! name, or `name (n).ext` beside a taken one; in 512 KB chunks, never over a file already there; and a file taken out
//! of the box before it was sent goes to the trash.

use crate::client::{CallError, Connection};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::future::Future;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const CHAT: &str = "A0.chatSession";
const FILES: &str = "A1.workspaceFiles";

/// A chunk's size (`MAX_FILE_CHUNK_BYTES`).
pub const CHUNK_BYTES: usize = 512 * 1024;

/// What the box says when the chat's omp is older than files (`OLDER_OMP_FILES`).
pub const OLDER_OMP_FILES: &str = "This chat still runs on the version from before the update, which takes no files. It moves to the new one once this reply ends; attach the file again then.";

/// A size as people read it: bytes, KB or MB (`sizeText`).
pub fn size_text(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / 1024.0 / 1024.0)
    }
}

/// The chat's folder on the server.
pub async fn local_folder(connection: &Connection, thread_id: &str) -> Result<String, String> {
    let answer = connection
        .call(CHAT, "request", json!({ "threadId": thread_id, "method": "local_folder", "params": {} }))
        .await
        .map_err(|error| match &error {
            CallError::App(app) if app.details.get("omp").and_then(|omp| omp["code"].as_str()) == Some("unknown_method") => {
                OLDER_OMP_FILES.to_owned()
            }
            _ => error.to_string(),
        })?;
    answer["folder"].as_str().map(str::to_owned).ok_or_else(|| "The server named no folder for the chat.".to_owned())
}

/// The names in the chat's folder, with `call(method, args)` on the files port.
pub async fn names<C, Fut>(call: &C, folder: &str) -> Result<HashSet<String>, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, CallError>>,
{
    let listed = call("list", json!({ "folder": folder, "showIgnored": true })).await.map_err(|error| error.to_string())?;
    Ok(listed["entries"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry["name"].as_str().map(str::to_owned))
        .collect())
}

/// `name` split before its extension, as the Files panel splits it (`names.ts`): a dotfile or no dot has none.
fn split_name(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 => (&name[..dot], &name[dot..]),
        _ => (name, ""),
    }
}

/// The name a file takes in the folder: its own, else the first `name (n).ext` not taken (`keepBothName`).
pub fn free_name(wanted: &str, taken: &HashSet<String>) -> String {
    let wanted = if wanted.is_empty() { "file" } else { wanted };
    if !taken.contains(wanted) {
        return wanted.to_owned();
    }
    let (stem, extension) = split_name(wanted);
    (1..).map(|n| format!("{stem} ({n}){extension}")).find(|candidate| !taken.contains(candidate)).unwrap()
}

/// This computer's Downloads folder, as the desktop names it: `XDG_DOWNLOAD_DIR` in `user-dirs.dirs` (`$HOME/...`
/// spelled out), else `~/Downloads`.
pub fn downloads_dir() -> std::path::PathBuf {
    let home = std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_else(|| "/".into());
    let config = std::env::var_os("XDG_CONFIG_HOME").map(std::path::PathBuf::from).unwrap_or_else(|| home.join(".config"));
    std::fs::read_to_string(config.join("user-dirs.dirs"))
        .ok()
        .and_then(|text| download_dir_in(&text, &home))
        .unwrap_or_else(|| home.join("Downloads"))
}

/// `XDG_DOWNLOAD_DIR` in a `user-dirs.dirs` file's text, with `$HOME` replaced; none when the file does not set it.
pub fn download_dir_in(text: &str, home: &Path) -> Option<std::path::PathBuf> {
    let line = text.lines().map(str::trim).find(|line| line.starts_with("XDG_DOWNLOAD_DIR="))?;
    let value = line["XDG_DOWNLOAD_DIR=".len()..].trim_matches('"');
    let path = match value.strip_prefix("$HOME") {
        Some(rest) => home.join(rest.trim_start_matches('/')),
        None => std::path::PathBuf::from(value),
    };
    path.is_absolute().then_some(path)
}

/// Writes `text` into `dir` as `name`, or as the first `name (n).ext` free there, as a browser's download does; the
/// path written. Never replaces a file (the name is taken with `create_new`), and only the name's last part is used,
/// so a name from the server never picks the folder.
pub fn save_new(dir: &Path, name: &str, text: &str) -> std::io::Result<std::path::PathBuf> {
    use std::io::Write;
    std::fs::create_dir_all(dir)?;
    let name = Path::new(name).file_name().and_then(|last| last.to_str()).unwrap_or("");
    let mut taken = HashSet::new();
    loop {
        let candidate = free_name(name, &taken);
        let path = dir.join(&candidate);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                file.write_all(text.as_bytes())?;
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                taken.insert(candidate);
            }
            Err(error) => return Err(error),
        }
    }
}

/// What a write expects of the file already at its place (`beginWrite`'s `expectedHash`): nothing there (null), any
/// file or none (left out: it overwrites), or this version (its hash).
#[derive(Debug, Clone, PartialEq)]
pub enum Expect {
    Absent,
    Any,
    Hash(String),
}

/// A write the server turned down: its code (`conflict`: a file is there, or it changed) and its words.
#[derive(Debug, Clone, PartialEq)]
pub struct WriteFailure {
    pub code: String,
    pub message: String,
}

impl WriteFailure {
    pub(crate) fn of(error: CallError) -> WriteFailure {
        match error {
            CallError::App(error) => WriteFailure { code: error.code, message: error.message },
            other => WriteFailure { code: String::new(), message: other.to_string() },
        }
    }

    pub(crate) fn local(message: String) -> WriteFailure {
        WriteFailure { code: String::new(), message }
    }
}

/// What a write reads, from its beginning again when the server lost what it had.
pub trait Source: Read + Seek + Send {}
impl<T: Read + Seek + Send> Source for T {}

/// An upload whose server let go of it (it was replaced, or the line was away for too long) begins anew this often.
const BEGINS: u32 = 5;

/// Writes `size` bytes from `source` to `path` in `folder` (`transfer.ts` `uploadChunks`) with `call(method, args)` on
/// the files port: begun with what it expects of the file there, in 512 KB chunks, committed once all went; `sent`
/// hears the bytes sent after each chunk, and `cancelled` is asked between chunks (then nothing is committed and the
/// server drops the upload). `call` may ask a step again whose answer was lost: the server knows one it did already. The
/// file's new hash.
#[allow(clippy::too_many_arguments)]
pub async fn write_file<C, Fut>(
    call: &C,
    folder: &str,
    path: &str,
    source: &mut dyn Source,
    size: u64,
    expect: &Expect,
    sent: impl Fn(u64),
    cancelled: impl Fn() -> bool,
) -> Result<String, WriteFailure>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, CallError>>,
{
    let mut begin = json!({ "folder": folder, "path": path });
    match expect {
        Expect::Absent => begin["expectedHash"] = Value::Null,
        Expect::Any => {}
        Expect::Hash(hash) => begin["expectedHash"] = json!(hash),
    }
    let mut begins = 1;
    loop {
        let mut whole = false;
        let failure = match write_once(call, &begin, source, size, &sent, &cancelled, &mut whole).await {
            Err(failure) if failure.code == "not_found" && begins < BEGINS => failure,
            ended => return ended,
        };
        begins += 1;
        // The server that was replaced may have written it already, its answer lost with the line.
        if whole && *expect != Expect::Any {
            let there = call("stat", json!({ "folder": folder, "path": path })).await.unwrap_or_default();
            let hash = there["hash"].as_str().filter(|hash| *expect != Expect::Hash((*hash).to_owned()));
            if let (Some(hash), Some(true)) = (hash, there["size"].as_u64().map(|now| now == size)) {
                return Ok(hash.to_owned());
            }
        }
        if cancelled() {
            return Err(failure);
        }
    }
}

async fn write_once<C, Fut>(
    call: &C,
    begin: &Value,
    source: &mut dyn Source,
    size: u64,
    sent: &impl Fn(u64),
    cancelled: &impl Fn() -> bool,
    whole: &mut bool,
) -> Result<String, WriteFailure>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, CallError>>,
{
    let begun = call("beginWrite", begin.clone()).await.map_err(WriteFailure::of)?;
    let upload_id = begun["uploadId"].as_str().ok_or_else(|| WriteFailure::local("The server gave no upload.".into()))?.to_owned();
    source.seek(SeekFrom::Start(0)).map_err(|error| WriteFailure::local(error.to_string()))?;
    let mut chunk = vec![0u8; CHUNK_BYTES];
    let mut offset: u64 = 0;
    while offset < size {
        if cancelled() {
            return Err(WriteFailure::local("The upload was cancelled.".into()));
        }
        let want = CHUNK_BYTES.min((size - offset) as usize);
        source.read_exact(&mut chunk[..want]).map_err(|error| WriteFailure::local(error.to_string()))?;
        let bytes = STANDARD.encode(&chunk[..want]);
        call("writeChunk", json!({ "uploadId": upload_id, "offset": offset, "bytes": bytes }))
            .await
            .map_err(WriteFailure::of)?;
        offset += want as u64;
        sent(offset);
    }
    if cancelled() {
        return Err(WriteFailure::local("The upload was cancelled.".into()));
    }
    *whole = true;
    let committed = call("commit", json!({ "uploadId": upload_id })).await.map_err(WriteFailure::of)?;
    Ok(committed["hash"].as_str().unwrap_or_default().to_owned())
}

/// Uploads the file at `path` as `name` into `folder`, never over a file there; `sent` hears the bytes sent after each
/// chunk, and `cancelled` is asked between chunks (then nothing is committed and the server drops the upload).
pub async fn upload<C, Fut>(
    call: &C,
    folder: &str,
    name: &str,
    path: &Path,
    sent: impl Fn(u64),
    cancelled: impl Fn() -> bool,
) -> Result<(), String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, CallError>>,
{
    let mut file = std::fs::File::open(path).map_err(|error| format!("{}: {error}", path.display()))?;
    let size = file.metadata().map_err(|error| error.to_string())?.len();
    write_file(call, folder, name, &mut file, size, &Expect::Absent, sent, cancelled)
        .await
        .map(|_| ())
        .map_err(|failure| failure.message)
}

/// Takes a file this box uploaded, then took out before sending, out of the chat's folder (to the trash).
pub async fn trash(connection: &Connection, folder: &str, name: &str) -> Result<(), String> {
    connection.call(FILES, "trash", json!({ "folder": folder, "path": name })).await.map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::AppError;
    use std::cell::RefCell;

    /// A server that is replaced once: before the chunk at 512 KB, or right after it wrote the file.
    fn replaced(after_commit: bool) -> (Result<String, WriteFailure>, Vec<String>) {
        let bytes = vec![7u8; CHUNK_BYTES + 10];
        let (asked, gone) = (RefCell::new(Vec::new()), RefCell::new(false));
        let call = |method: &'static str, args: Value| {
            asked.borrow_mut().push(format!("{method} {}", args["offset"].as_u64().unwrap_or_default()));
            let last = if after_commit { method == "commit" } else { method == "writeChunk" && args["offset"] != 0 };
            let lost = last && !gone.replace(*gone.borrow() || last);
            let answer = match method {
                _ if lost => Err(CallError::App(AppError { code: "not_found".into(), message: "gone".into(), retryable: false, details: Default::default() })),
                "stat" => Ok(json!({ "hash": "new", "size": CHUNK_BYTES + 10 })),
                "commit" => Ok(json!({ "hash": "new" })),
                _ => Ok(json!({ "uploadId": "u" })),
            };
            std::future::ready(answer)
        };
        let mut source = std::io::Cursor::new(&bytes[..]);
        let written = write_file(&call, "/f", "big.bin", &mut source, bytes.len() as u64, &Expect::Absent, |_| (), || false);
        let written = tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(written);
        (written, asked.into_inner())
    }

    #[test]
    fn a_file_whose_server_was_replaced_begins_anew_and_one_written_already_is_not_written_twice() {
        let (written, asked) = replaced(false);
        assert_eq!(written, Ok("new".to_owned()));
        let whole = ["beginWrite 0", "writeChunk 0", "writeChunk 524288"];
        assert_eq!(asked, [&whole[..], &whole[..], &["commit 0"]].concat());
        let (written, asked) = replaced(true);
        assert_eq!(written, Ok("new".to_owned()));
        assert_eq!(asked, [&whole[..], &["commit 0", "stat 0"]].concat());
    }

    fn taken(names: &[&str]) -> HashSet<String> {
        names.iter().map(|name| (*name).to_owned()).collect()
    }

    #[test]
    fn a_file_keeps_its_name_or_takes_the_next_free_copy_name() {
        assert_eq!(free_name("notes.pdf", &taken(&[])), "notes.pdf");
        assert_eq!(free_name("notes.pdf", &taken(&["notes.pdf"])), "notes (1).pdf");
        assert_eq!(free_name("notes.pdf", &taken(&["notes.pdf", "notes (1).pdf"])), "notes (2).pdf");
        assert_eq!(free_name("archive.tar.gz", &taken(&["archive.tar.gz"])), "archive.tar (1).gz");
        assert_eq!(free_name(".env", &taken(&[".env"])), ".env (1)");
        assert_eq!(free_name("Makefile", &taken(&["Makefile"])), "Makefile (1)");
        assert_eq!(free_name("", &taken(&[])), "file");
        assert_eq!(free_name("", &taken(&["file"])), "file (1)");
    }

    #[test]
    fn the_downloads_folder_is_the_one_the_desktop_names() {
        let home = Path::new("/home/someone");
        let file = "# written by xdg-user-dirs-update\nXDG_DESKTOP_DIR=\"$HOME/Desktop\"\nXDG_DOWNLOAD_DIR=\"$HOME/Téléchargements\"\n";
        assert_eq!(download_dir_in(file, home), Some(home.join("Téléchargements")));
        assert_eq!(download_dir_in("XDG_DOWNLOAD_DIR=\"/data/dl\"", home), Some("/data/dl".into()));
        assert_eq!(download_dir_in("XDG_DOWNLOAD_DIR=\"$HOME/\"", home), Some(home.to_path_buf()));
        assert_eq!(download_dir_in("XDG_DESKTOP_DIR=\"$HOME/Desktop\"", home), None);
        assert_eq!(download_dir_in("XDG_DOWNLOAD_DIR=\"relative\"", home), None);
    }

    #[test]
    fn a_download_takes_a_free_name_in_its_folder_and_never_leaves_it() {
        let dir = std::env::temp_dir().join(format!("omp-save-new-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let first = save_new(&dir, "omp-app-debug.txt", "one").unwrap();
        let second = save_new(&dir, "omp-app-debug.txt", "two").unwrap();
        assert_eq!(first, dir.join("omp-app-debug.txt"));
        assert_eq!(second, dir.join("omp-app-debug (1).txt"));
        assert_eq!(std::fs::read_to_string(&first).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(&second).unwrap(), "two");
        // A name with folders in it is cut to its last part.
        assert_eq!(save_new(&dir, "../escape.txt", "three").unwrap(), dir.join("escape.txt"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_size_reads_as_the_web_box_says_it() {
        // The web's `sizeText` for the same sizes (`tools/attach.test.ts` holds `attach.mjs` to it).
        assert_eq!(size_text(0), "0 B");
        assert_eq!(size_text(1023), "1023 B");
        assert_eq!(size_text(1024), "1.0 KB");
        assert_eq!(size_text(1536), "1.5 KB");
        assert_eq!(size_text(1024 * 1024 - 1), "1024.0 KB");
        assert_eq!(size_text(1024 * 1024), "1.0 MB");
        assert_eq!(size_text(2_516_582), "2.4 MB");
        assert_eq!(size_text(100 * 1024 * 1024 + 1), "100.0 MB");
    }
}
