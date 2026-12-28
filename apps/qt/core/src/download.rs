//! A file of a chat's folder saved on this computer, as the web app's Download does: the server streams it at a link
//! (`downloadLink`, `/download/<ticket>`), and it is written to a hidden `.part` file beside its place, with its progress,
//! until it is whole; then it takes its name. A stop or a failure leaves nothing behind.

use std::future::Future;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

/// How often the progress is told, at most.
const PROGRESS_EVERY: Duration = Duration::from_millis(200);
/// What a stopped download ends with.
pub const STOPPED: &str = "cancelled";

/// Where a file's link is, and its size.
#[derive(Debug, Clone, PartialEq)]
pub struct Link {
    pub url: String,
    pub size: u64,
}

/// The server's link for `path` of `folder`, on `origin`. None from a server that has no links yet (one older than
/// them), which still serves the file in pieces (`files::read_whole`).
pub async fn link<C, Fut>(origin: &str, folder: &str, path: &str, call: C) -> Result<Option<Link>, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    match call("downloadLink", json!({ "folder": folder, "path": path })).await {
        Ok(answer) => {
            let at = answer["path"].as_str().filter(|at| at.starts_with("/download/")).ok_or("the server gave no link")?;
            Ok(Some(Link { url: format!("{}{at}", origin.trim_end_matches('/')), size: answer["size"].as_u64().unwrap_or(0) }))
        }
        Err(message) if message.starts_with("Unknown method ") => Ok(None),
        Err(message) => Err(message),
    }
}

/// The hidden file a download is written to until it is whole: `.name.part` beside `dest`.
pub fn part_path(dest: &Path) -> PathBuf {
    let name = dest.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    dest.with_file_name(format!(".{name}.part"))
}

/// Writes a small file that came whole to `dest`, as `fetch` does: beside its place first.
pub fn write_whole(dest: &Path, bytes: &[u8]) -> Result<(), String> {
    let part = part_path(dest);
    std::fs::write(&part, bytes).and_then(|()| std::fs::rename(&part, dest)).map_err(|error| {
        let _ = std::fs::remove_file(&part);
        format!("{}: {error}", dest.display())
    })
}

/// Writes what `url` serves to `dest`, telling `got` the bytes so far; `stop` ends it between pieces.
pub async fn fetch(url: &str, dest: &Path, mut got: impl FnMut(u64), stop: impl Fn() -> bool) -> Result<(), String> {
    let part = part_path(dest);
    let written = async {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .build()
            .map_err(|error| error.to_string())?;
        let mut answer = client.get(url).send().await.map_err(|error| error.to_string())?;
        if !answer.status().is_success() {
            let status = answer.status();
            let said = answer.text().await.unwrap_or_default();
            return Err(if said.trim().is_empty() { format!("the server answered {status}") } else { said.trim().to_owned() });
        }
        let mut file = std::fs::File::create(&part).map_err(|error| format!("{}: {error}", part.display()))?;
        let mut so_far = 0u64;
        let mut told = Instant::now();
        while let Some(piece) = answer.chunk().await.map_err(|error| error.to_string())? {
            if stop() {
                return Err(STOPPED.to_owned());
            }
            file.write_all(&piece).map_err(|error| format!("{}: {error}", part.display()))?;
            so_far += piece.len() as u64;
            if told.elapsed() >= PROGRESS_EVERY {
                got(so_far);
                told = Instant::now();
            }
        }
        file.flush().map_err(|error| error.to_string())?;
        got(so_far);
        std::fs::rename(&part, dest).map_err(|error| format!("{}: {error}", dest.display()))
    }
    .await;
    if written.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    written
}
