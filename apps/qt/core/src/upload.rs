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
use std::io::Read;
use std::path::Path;

const CHAT: &str = "A0.chatSession";
const FILES: &str = "A1.workspaceFiles";

/// A chunk's size (`MAX_FILE_CHUNK_BYTES`).
pub const CHUNK_BYTES: usize = 512 * 1024;

/// What the box says when the chat's omp is older than files (`OLDER_OMP_FILES`).
pub const OLDER_OMP_FILES: &str = "This chat still runs the omp from before the update, which takes no files. It moves to the new one once this reply ends; attach the file again then.";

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

/// The names in the chat's folder.
pub async fn names(connection: &Connection, folder: &str) -> Result<HashSet<String>, String> {
    let listed = connection
        .call(FILES, "list", json!({ "folder": folder, "showIgnored": true }))
        .await
        .map_err(|error| error.to_string())?;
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

/// Writes `size` bytes from `source` to `path` in `folder` (`transfer.ts` `uploadChunks`) with `call(method, args)` on
/// the files port: begun with what it expects of the file there, in 512 KB chunks, committed once all went; `sent`
/// hears the bytes sent after each chunk, and `cancelled` is asked between chunks (then nothing is committed and the
/// server drops the upload). The file's new hash.
#[allow(clippy::too_many_arguments)]
pub async fn write_file<C, Fut>(
    call: &C,
    folder: &str,
    path: &str,
    source: &mut (dyn Read + Send),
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
    let begun = call("beginWrite", begin).await.map_err(WriteFailure::of)?;
    let upload_id = begun["uploadId"].as_str().ok_or_else(|| WriteFailure::local("The server gave no upload.".into()))?.to_owned();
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
    let committed = call("commit", json!({ "uploadId": upload_id })).await.map_err(WriteFailure::of)?;
    Ok(committed["hash"].as_str().unwrap_or_default().to_owned())
}

/// Uploads the file at `path` as `name` into `folder`, never over a file there; `sent` hears the bytes sent after each
/// chunk, and `cancelled` is asked between chunks (then nothing is committed and the server drops the upload).
pub async fn upload(
    connection: &Connection,
    folder: &str,
    name: &str,
    path: &Path,
    sent: impl Fn(u64),
    cancelled: impl Fn() -> bool,
) -> Result<(), String> {
    let mut file = std::fs::File::open(path).map_err(|error| format!("{}: {error}", path.display()))?;
    let size = file.metadata().map_err(|error| error.to_string())?.len();
    let call = |method: &'static str, args: Value| connection.call(FILES, method, args);
    write_file(&call, folder, name, &mut file, size, &Expect::Absent, sent, cancelled)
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
