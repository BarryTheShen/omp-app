//! A file shown in the app's viewer (#8, #10), read through the app's server (`A1.workspaceFiles`), as the web app's
//! file links and Files panel open its viewer. Which viewer is the web's choice (`panels/files/viewer.ts`): text
//! editable up to 2 MiB, read-only to 20 MiB (the first 2 MiB, then Load all); PDF, audio and video are the system's
//! app's here, HTML shows as its source. A file this viewer cannot show is saved on this computer and opened there.

use std::future::Future;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde_json::{json, Value};

const MIB: u64 = 1024 * 1024;
/// Text read at first: the first 2 MiB, editable up to this size (the web's `TEXT_EDIT_BYTES`).
pub const TEXT_READ_BYTES: u64 = 2 * MIB;
/// Text past this is not shown at all (the web's `TEXT_VIEW_BYTES`).
pub const TEXT_VIEW_BYTES: u64 = 20 * MIB;
pub const IMAGE_BYTES: u64 = 50 * MIB;
pub const HTML_BYTES: u64 = 5 * MIB;
/// The largest file saved for the system's app, and the largest PDF drawn (the web's media limit).
pub const SAVE_BYTES: u64 = 100 * MIB;
/// One read: the port's largest chunk.
pub const CHUNK_BYTES: u64 = 512 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Viewer {
    Text,
    Markdown,
    /// Its source, as text; a page of its own through a share (no web engine here to draw it).
    Html,
    Image,
    /// Drawn by Qt PDF from a copy kept on this computer.
    Pdf,
    /// Shown here as nothing: saved and opened with the system's app.
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Choice {
    pub viewer: Viewer,
    /// Text that can be edited and saved.
    pub editable: bool,
    /// Only the first 2 MiB are read at first; Load all reads the rest.
    pub partial: bool,
    /// Of unknown type: shown as text only if it is UTF-8.
    pub sniff: bool,
}

const TEXT_APPLICATION_TYPES: &[&str] =
    &["application/json", "application/x-ndjson", "application/x-ipynb+json", "application/xml", "application/toml"];
const IMAGE_TYPES: &[&str] = &[
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/avif",
    "image/bmp",
    "image/x-icon",
    "image/svg+xml",
];

/// Text and its limits (`asText`): editable, read-only from the start, or the system's app's.
fn as_text(viewer: Viewer, size: u64, sniff: bool) -> Choice {
    if size <= TEXT_READ_BYTES {
        Choice { viewer, editable: true, partial: false, sniff }
    } else if size <= TEXT_VIEW_BYTES && !sniff {
        Choice { viewer, editable: false, partial: true, sniff: false }
    } else {
        OTHER
    }
}

const OTHER: Choice = Choice { viewer: Viewer::Other, editable: false, partial: false, sniff: false };

/// Which viewer shows a file of this media type (as the server names it) and size (`chooseViewer`).
pub fn choose(media_type: &str, size: u64) -> Choice {
    let kind = media_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if kind == "text/markdown" {
        as_text(Viewer::Markdown, size, false)
    } else if kind == "text/html" {
        if size <= HTML_BYTES { Choice { viewer: Viewer::Html, editable: true, partial: false, sniff: false } } else { OTHER }
    } else if kind.starts_with("text/") || TEXT_APPLICATION_TYPES.contains(&kind.as_str()) {
        as_text(Viewer::Text, size, false)
    } else if IMAGE_TYPES.contains(&kind.as_str()) {
        if size <= IMAGE_BYTES { Choice { viewer: Viewer::Image, editable: false, partial: false, sniff: false } } else { OTHER }
    } else if kind == "application/pdf" {
        if size <= SAVE_BYTES { Choice { viewer: Viewer::Pdf, editable: false, partial: false, sniff: false } } else { OTHER }
    } else if kind.starts_with("audio/") || kind.starts_with("video/") {
        OTHER
    } else {
        as_text(Viewer::Text, size, true)
    }
}

/// How many bytes a viewer reads: text whole, or its first 2 MiB when partial until Load all (`all`); a picture, a page
/// and a PDF all of it; nothing for the system's app.
pub fn read_length(choice: Choice, size: u64, all: bool) -> u64 {
    match choice.viewer {
        Viewer::Text | Viewer::Markdown if choice.partial && !all => size.min(TEXT_READ_BYTES),
        Viewer::Text | Viewer::Markdown | Viewer::Html | Viewer::Image | Viewer::Pdf => size,
        Viewer::Other => 0,
    }
}

/// The text of bytes read from the start of a file: None when they are not UTF-8. When only the start was read, a
/// character cut at the end is left off.
pub fn decode_text(bytes: &[u8], whole: bool) -> Option<String> {
    match std::str::from_utf8(bytes) {
        Ok(text) => Some(text.to_owned()),
        Err(error) if !whole && error.error_len().is_none() => {
            Some(std::str::from_utf8(&bytes[..error.valid_up_to()]).ok()?.to_owned())
        }
        Err(_) => None,
    }
}

/// One chunk as the port returns it: its bytes, and the file's size and time when it was read.
#[derive(Debug, Clone, PartialEq)]
pub struct Chunk {
    pub bytes: Vec<u8>,
    pub size: u64,
    pub modified_ms: f64,
}

impl Chunk {
    pub fn from_result(value: &Value) -> Result<Chunk, String> {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(value["bytes"].as_str().ok_or("no bytes in the answer")?)
            .map_err(|_| "the bytes were not base64".to_owned())?;
        Ok(Chunk {
            bytes,
            size: value["size"].as_u64().ok_or("no size in the answer")?,
            modified_ms: value["modifiedMs"].as_f64().ok_or("no time in the answer")?,
        })
    }
}

/// The read call's arguments for one chunk.
pub fn read_args(folder: &str, path: &str, offset: u64, length: u64) -> Value {
    json!({ "folder": folder, "path": path, "offset": offset, "length": length })
}

/// The first `length` bytes of a file, chunk by chunk (`read(offset, length)`), started over when the file changes
/// between chunks (its size or time), at most three times. Returns the bytes and the file's size.
pub async fn read_start<F, Fut>(length: u64, mut read: F) -> Result<(Vec<u8>, u64), String>
where
    F: FnMut(u64, u64) -> Fut,
    Fut: Future<Output = Result<Chunk, String>>,
{
    'attempt: for _ in 0..3 {
        let mut bytes = Vec::with_capacity(length.min(SAVE_BYTES) as usize);
        let mut seen: Option<(u64, f64)> = None;
        while (bytes.len() as u64) < length {
            let offset = bytes.len() as u64;
            let chunk = read(offset, (length - offset).min(CHUNK_BYTES)).await?;
            match seen {
                Some(was) if was != (chunk.size, chunk.modified_ms) => continue 'attempt,
                _ => seen = Some((chunk.size, chunk.modified_ms)),
            }
            if chunk.bytes.is_empty() {
                // The file got shorter than its size said: what was read is all there is.
                return Ok((bytes, chunk.size));
            }
            bytes.extend_from_slice(&chunk.bytes);
        }
        return Ok((bytes, seen.map_or(0, |(size, _)| size)));
    }
    Err("it kept changing while it was read".to_owned())
}

/// Where files are kept for the viewer and the system's app: `$XDG_CACHE_HOME/omp-desktop/files`, else
/// `~/.cache/omp-desktop/files`.
pub fn cache_dir() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CACHE_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".cache")))?;
    Some(base.join("omp-desktop").join("files"))
}

/// Keeps a file's bytes under `dir`, in a folder of its own named for the file's place, under the file's own name (so
/// the system's app shows that name): `<dir>/<folder-and-path hash>/<name>`.
pub fn keep(dir: &Path, folder: &str, path: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hasher = DefaultHasher::new();
    (folder, path).hash(&mut hasher);
    let name = path.rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or("file");
    let place = dir.join(format!("{:016x}", hasher.finish()));
    std::fs::create_dir_all(&place)?;
    let file = place.join(name);
    std::fs::write(&file, bytes)?;
    Ok(file)
}

/// The language a file's code is in, for its colours: its extension, or its name for the ones without one.
pub fn language_of(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => extension.to_owned(),
        _ => name.to_owned(),
    }
}

/// A kept file's `file://` address, for the viewer's picture and the system's app.
pub fn file_url(path: &Path) -> Option<String> {
    url::Url::from_file_path(path).ok().map(String::from)
}

/// Code's colour runs as the window takes them: `[[colour, text], …]`, the colour a `syn-*` name or "" for the text's own.
pub fn runs_json(runs: &[(Option<crate::highlight::Syn>, String)]) -> Value {
    Value::Array(runs.iter().map(|(syn, text)| json!([syn.map_or("", |syn| syn.name()), text])).collect())
}

/// A source's colours as the viewer takes them, or None for a text without any: where each run starts (in the window's
/// UTF-16 units) and which of `names` it has, "" for the text's own colour. Its words are the viewer's already: with them
/// in it, a file of 4,000 lines had 40,000 pieces of text to read in the window.
pub fn colouring(text: &str, path: &str) -> Option<Value> {
    let runs = crate::highlight::highlight(text, &language_of(path))?;
    let mut names = vec![""];
    let (mut at, mut of) = (Vec::with_capacity(runs.len()), Vec::with_capacity(runs.len()));
    let mut start = 0;
    for (syn, words) in &runs {
        let name = syn.map_or("", |syn| syn.name());
        let index = names.iter().position(|known| *known == name).unwrap_or_else(|| {
            names.push(name);
            names.len() - 1
        });
        at.push(start);
        of.push(index);
        start += words.encode_utf16().count();
    }
    Some(json!({ "names": names, "at": at, "of": of }))
}

/// The port the files are read through.
pub const WORKSPACE_FILES: &str = "A1.workspaceFiles";

/// What the viewer shows of a file of `folder` at `path`, read with `call(method, args)` (the files port): the fields
/// of `viewedFile` past its place (`viewer`, `size`, `hash`, and `text`, `from`, `cut`, `editable` or `image`); a source's
/// colours come by themselves (`colouring`). Long text is read to its first 2 MiB unless `all` (Load all). A picture is kept under `cache` for the
/// window to draw.
pub async fn view<C, Fut>(folder: &str, path: &str, cache: Option<&Path>, all: bool, call: C) -> Result<Value, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let stat = call("stat", json!({ "folder": folder, "path": path })).await?;
    if stat["kind"] == "directory" {
        return Err("it is a folder, not a file".to_owned());
    }
    let size = stat["size"].as_u64().unwrap_or(0);
    let hash = stat["hash"].clone();
    let choice = choose(stat["mediaType"].as_str().unwrap_or("application/octet-stream"), size);
    let (bytes, _) = read_start(read_length(choice, size, all), |offset, length| {
        let read = call("read", read_args(folder, path, offset, length));
        async move { Chunk::from_result(&read.await?) }
    })
    .await?;
    let other = || json!({ "viewer": "other", "size": size, "hash": hash });
    Ok(match choice.viewer {
        Viewer::Text | Viewer::Markdown | Viewer::Html => {
            let Some(text) = decode_text(&bytes, bytes.len() as u64 >= size) else { return Ok(other()) };
            let cut = (bytes.len() as u64) < size;
            // Only a file read whole is edited: a save writes the whole file.
            let editable = choice.editable && !cut;
            if choice.viewer == Viewer::Markdown {
                let from = path.rsplit_once('/').map_or("", |(dir, _)| dir);
                json!({ "viewer": "markdown", "size": size, "hash": hash, "text": text, "from": from, "cut": cut,
                    "editable": editable })
            } else {
                let viewer = if choice.viewer == Viewer::Html { "html" } else { "text" };
                json!({ "viewer": viewer, "size": size, "hash": hash, "text": text, "cut": cut,
                    "editable": editable })
            }
        }
        Viewer::Image | Viewer::Pdf => {
            let kept = cache
                .ok_or("this computer has no folder to keep it in")
                .and_then(|dir| keep(dir, folder, path, &bytes).map_err(|_| "it could not be kept on this computer"))?;
            if choice.viewer == Viewer::Pdf {
                json!({ "viewer": "pdf", "size": size, "pdf": file_url(&kept) })
            } else {
                json!({ "viewer": "image", "size": size, "image": file_url(&kept) })
            }
        }
        Viewer::Other => other(),
    })
}

/// A whole file of `size` bytes, chunk by chunk, read again from the start if it changes meanwhile.
pub(crate) async fn read_whole<C, Fut>(folder: &str, path: &str, size: u64, call: &C) -> Result<Vec<u8>, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let (bytes, _) = read_start(size, |offset, length| {
        let read = call("read", read_args(folder, path, offset, length));
        async move { Chunk::from_result(&read.await?) }
    })
    .await?;
    Ok(bytes)
}

/// The whole file, kept under `cache` for the system's app: its `file://` address. Files past 100 MiB are not.
pub async fn save<C, Fut>(folder: &str, path: &str, cache: &Path, call: C) -> Result<String, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let stat = call("stat", json!({ "folder": folder, "path": path })).await?;
    let size = stat["size"].as_u64().unwrap_or(0);
    if size > SAVE_BYTES {
        return Err("it is over 100 MiB".to_owned());
    }
    let bytes = read_whole(folder, path, size, &call).await?;
    let kept = keep(cache, folder, path, &bytes).map_err(|_| "it could not be kept on this computer".to_owned())?;
    file_url(&kept).ok_or_else(|| "it could not be kept on this computer".to_owned())
}

/// Download from a server older than download links (`download.rs` streams from one): the whole file read in pieces,
/// then written to `dest` on this computer.
pub async fn download<C, Fut>(folder: &str, path: &str, dest: &Path, call: C) -> Result<(), String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let stat = call("stat", json!({ "folder": folder, "path": path })).await?;
    let bytes = read_whole(folder, path, stat["size"].as_u64().unwrap_or(0), &call).await?;
    std::fs::write(dest, &bytes).map_err(|error| format!("{}: {error}", dest.display()))
}
