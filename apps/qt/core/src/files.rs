//! A file shown in the app's viewer (#8, #10), read through the app's server (`A1.workspaceFiles`), as the web app's
//! file links and Files panel open its viewer. Which viewer is the web's choice (`panels/files/viewer.ts`): text
//! editable up to 2 MiB, read-only to 20 MiB (the first 2 MiB, then Load all); a PDF, sound and video play and draw from a
//! copy on this computer, and a Word, PowerPoint or Excel file from the pages its server makes of it; HTML shows as its
//! source; what is in a table, a notebook or an archive is read by `previews.rs`. A file this viewer cannot show is saved
//! on this computer and opened there.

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
/// The largest file saved for the system's app, and the largest PDF, sound and video (the web's media limit).
pub const SAVE_BYTES: u64 = 100 * MIB;
/// The files kept on this computer take at most this together; the ones opened longest ago go first.
pub const KEPT_ON_DISK_BYTES: u64 = 500 * MIB;
/// One read: the port's largest chunk.
pub const CHUNK_BYTES: u64 = 512 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Viewer {
    Text,
    Markdown,
    /// Drawn by Qt's web view, its source beside it.
    Html,
    Image,
    /// Drawn by Qt PDF from a copy kept on this computer.
    Pdf,
    /// Played by Qt Multimedia from a copy kept on this computer.
    Audio,
    Video,
    /// Text whose rows, folds and cells the web's own code reads (`previews.rs`), its source beside it.
    Table,
    Json,
    Notebook,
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
    "image/heic",
    "image/heif",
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

/// Shown whole and only looked at.
const fn shown(viewer: Viewer) -> Choice {
    Choice { viewer, editable: false, partial: false, sniff: false }
}
const OTHER: Choice = shown(Viewer::Other);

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
        if size <= IMAGE_BYTES { shown(Viewer::Image) } else { OTHER }
    } else if size > SAVE_BYTES {
        OTHER
    } else if kind == "application/pdf" {
        shown(Viewer::Pdf)
    } else if kind.starts_with("audio/") {
        shown(Viewer::Audio)
    } else if kind.starts_with("video/") {
        shown(Viewer::Video)
    } else {
        as_text(Viewer::Text, size, true)
    }
}

/// Which viewer shows the file at `path` (`choosePanelViewer`), of those that are not made pages of or listed.
pub fn choose_for(path: &str, media_type: &str, size: u64) -> Choice {
    let ending = ending_of(path);
    // An older server has no name for what a phone's camera writes.
    let choice = choose(if matches!(ending.as_str(), "heic" | "heif") { "image/heic" } else { media_type }, size);
    match ending.as_str() {
        "json" | "jsonl" | "ndjson" if choice.viewer == Viewer::Text => Choice { viewer: Viewer::Json, ..choice },
        "csv" | "tsv" if choice.viewer == Viewer::Text => Choice { viewer: Viewer::Table, ..choice },
        // A part of a notebook cannot be read: one longer than can be edited is read whole too.
        "ipynb" if choice.viewer == Viewer::Text => Choice { viewer: Viewer::Notebook, partial: false, ..choice },
        _ => choice,
    }
}

/// The files that open as pages (Office's, and TIFF), by the end of their names; of a workbook each sheet is one page.
/// They are the contract's lists (`tools/previews.test.ts` holds them to it).
const SHEET_ENDINGS: &[&str] = &["xls", "xlsx", "xlsm", "ods"];
const PAGE_ENDINGS: &[&str] = &["doc", "docx", "odt", "rtf", "ppt", "pptx", "odp", "tif", "tiff"];

/// The end of a file's name, in small letters: `docx`; "" for none.
pub fn ending_of(path: &str) -> String {
    path.rsplit('/').next().and_then(|name| name.rsplit_once('.')).map_or(String::new(), |(_, ending)| ending.to_ascii_lowercase())
}

/// Whether a file that opens as pages is a workbook; None for one that opens otherwise.
pub fn office(path: &str) -> Option<bool> {
    let ending = ending_of(path);
    let sheets = SHEET_ENDINGS.contains(&ending.as_str());
    (sheets || PAGE_ENDINGS.contains(&ending.as_str())).then_some(sheets)
}

/// The archives whose names are listed (the contract's `ARCHIVE_ENDINGS`).
const ARCHIVE_ENDINGS: &[&str] = &["zip", "tar", "tar.gz", "tgz"];

pub fn is_archive(path: &str) -> bool {
    let path = path.to_ascii_lowercase();
    ARCHIVE_ENDINGS.iter().any(|ending| path.strip_suffix(ending).is_some_and(|rest| rest.ends_with('.')))
}

/// How many bytes a viewer reads: text whole, or its first 2 MiB when partial until Load all (`all`); a picture, a page,
/// a PDF, sound and video all of it; nothing for the system's app.
pub fn read_length(choice: Choice, size: u64, all: bool) -> u64 {
    match choice.viewer {
        Viewer::Text | Viewer::Markdown | Viewer::Table | Viewer::Json if choice.partial && !all => size.min(TEXT_READ_BYTES),
        Viewer::Other => 0,
        _ => size,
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

/// A CSV's or TSV's text (the web's `decodeTable`). Excel does not always write one in UTF-8: it is read as UTF-16 when it
/// begins with that one's mark, and as GB18030 (a Chinese Windows's) when all of it is valid there; its name comes with it.
pub fn decode_table(bytes: &[u8], whole: bool) -> Option<(String, Option<&'static str>)> {
    let (encoding, name) = match bytes {
        [0xff, 0xfe, ..] => (encoding_rs::UTF_16LE, "UTF-16"),
        [0xfe, 0xff, ..] => (encoding_rs::UTF_16BE, "UTF-16"),
        _ => match decode_text(bytes, whole) {
            Some(text) => return Some((text, None)),
            None => (encoding_rs::GB18030, "GB18030"),
        },
    };
    let mut decoder = encoding.new_decoder_with_bom_removal();
    let mut text = String::with_capacity(decoder.max_utf8_buffer_length_without_replacement(bytes.len())?);
    let (ended, _) = decoder.decode_to_string_without_replacement(bytes, &mut text, whole);
    (ended == encoding_rs::DecoderResult::InputEmpty).then_some((text, Some(name)))
}

/// One chunk as the port returns it: its bytes, and the file's size and time when it was read.
#[derive(Debug, Clone, PartialEq)]
pub struct Chunk {
    pub bytes: Vec<u8>,
    pub size: u64,
    pub modified_ms: f64,
}

/// The bytes of an answer.
fn decoded(answer: &Value) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD
        .decode(answer["bytes"].as_str().ok_or("no bytes in the answer")?)
        .map_err(|_| "the bytes were not base64".to_owned())
}

impl Chunk {
    pub fn from_result(value: &Value) -> Result<Chunk, String> {
        Ok(Chunk {
            bytes: decoded(value)?,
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

const NO_CACHE: &str = "this computer has no folder to keep it in";
const NOT_KEPT: &str = "it could not be kept on this computer";

/// Where files are kept for the viewer and the system's app: `$XDG_CACHE_HOME/omp-desktop/files`, else
/// `~/.cache/omp-desktop/files`.
pub fn cache_dir() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CACHE_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".cache")))?;
    Some(base.join("omp-desktop").join("files"))
}

/// Where a file is kept under `dir`: in a folder of its own named for `what` it is, under the file's own name (so the
/// system's app shows that name): `<dir>/<hash>/<name>`.
fn place_of(dir: &Path, what: impl std::hash::Hash, path: &str) -> PathBuf {
    use std::hash::{DefaultHasher, Hasher};
    let mut hasher = DefaultHasher::new();
    what.hash(&mut hasher);
    let name = path.rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or("file");
    dir.join(format!("{:016x}", hasher.finish())).join(name)
}

/// Keeps a file's bytes under `dir` for the system's app, in the place of what it had of that file before.
pub fn keep(dir: &Path, folder: &str, path: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    let file = place_of(dir, (folder, path), path);
    put(dir, &file, bytes)?;
    Ok(file)
}

/// Where this very version of a file is kept for the viewer: a changed one is another file, so what draws or plays the
/// one before keeps it whole, and the new one is read anew. Without the file's own name: Qt's FFmpeg writes the name of all
/// it opens to the system's log.
fn version_place(dir: &Path, folder: &str, path: &str, stat: &Value) -> PathBuf {
    let what = (folder, path, stat["size"].to_string(), stat["modifiedMs"].to_string());
    place_of(dir, what, &format!("file.{}", ending_of(path)))
}

/// Whether `file` is kept whole; it then counts as opened now.
pub(crate) fn is_kept(file: &Path, size: u64) -> bool {
    let whole = std::fs::metadata(file).is_ok_and(|info| info.is_file() && info.len() == size);
    if whole {
        let _ = std::fs::File::options().append(true).open(file).and_then(|file| file.set_modified(std::time::SystemTime::now()));
    }
    whole
}

/// Writes a copy into its folder under `dir`, whole before it has its name, and lets go of the oldest ones past the limit.
fn put(dir: &Path, file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let place = file.parent().unwrap_or(dir);
    std::fs::create_dir_all(place)?;
    let part = place.join(".new");
    std::fs::write(&part, bytes)?;
    std::fs::rename(&part, file)?;
    let_go(dir, file, KEPT_ON_DISK_BYTES);
    Ok(())
}

/// Lets go of the copies under `dir` that were opened longest ago, until the others take at most `most` bytes; `file`
/// stays.
pub fn let_go(dir: &Path, file: &Path, most: u64) {
    let within = |folder: &Path| std::fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path()).collect::<Vec<_>>();
    let mut kept: Vec<_> = within(dir)
        .into_iter()
        .filter(|place| file.parent() != Some(place.as_path()))
        .map(|place| {
            let files = within(&place).into_iter().filter_map(|file| file.metadata().ok());
            let (size, opened) = files.fold((0, std::time::SystemTime::UNIX_EPOCH), |(size, last), info| {
                (size + info.len(), info.modified().map_or(last, |at| at.max(last)))
            });
            (opened, size, place)
        })
        .collect();
    kept.sort_by(|a, b| b.0.cmp(&a.0));
    let mut held = file.metadata().map_or(0, |info| info.len());
    for (_, size, place) in kept {
        held += size;
        if held > most {
            let _ = std::fs::remove_dir_all(&place);
        }
    }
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

/// A file's stat with what it holds, as `open` answers it: no bytes for one longer than was asked for, which is read by its
/// parts (`view`).
#[derive(Debug, Clone, PartialEq)]
pub struct Opened {
    pub stat: Value,
    pub bytes: Option<Vec<u8>>,
}

impl Opened {
    pub fn of(mut answer: Value) -> Result<Opened, String> {
        let bytes = match (answer["text"].take(), answer["bytes"].as_str()) {
            (Value::String(text), _) => Some(text.into_bytes()),
            (_, Some(bytes)) => Some(
                base64::engine::general_purpose::STANDARD.decode(bytes).map_err(|_| "the bytes were not base64".to_owned())?,
            ),
            _ => None,
        };
        Ok(Opened { stat: answer["stat"].take(), bytes })
    }

    /// Whether `stat` is of the same version of the file.
    pub fn is_of(&self, stat: &Value) -> bool {
        ["kind", "size", "modifiedMs", "hash"].iter().all(|part| self.stat[part] == stat[part])
    }
}

/// A file as it is now, with what it holds when it is at most `most` bytes; its stat alone from a server without
/// `host.file-open` (`at_once`).
pub async fn open<C, Fut>(folder: &str, path: &str, most: u64, at_once: bool, call: C) -> Result<Opened, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    if at_once {
        return Opened::of(call("open", json!({ "folder": folder, "path": path, "most": most })).await?);
    }
    Ok(Opened { stat: call("stat", json!({ "folder": folder, "path": path })).await?, bytes: None })
}

/// The small files that came whole, the ones used last longest, so that one opened again shows at once, and one that a
/// text on the screen links to before it is clicked. In memory only.
#[derive(Default)]
pub struct Kept(Vec<(String, std::sync::Arc<Opened>)>);

/// What is kept in all.
const KEPT_BYTES: usize = 8 * MIB as usize;

impl Kept {
    /// The file as it came last; it may have changed since (`Opened::is_of`).
    pub fn get(&mut self, place: &str) -> Option<std::sync::Arc<Opened>> {
        let at = self.0.iter().position(|(kept, _)| kept == place)?;
        let file = self.0.remove(at);
        let opened = std::sync::Arc::clone(&file.1);
        self.0.push(file);
        Some(opened)
    }

    /// Keeps a file that came whole; one that did not only lets go of what was kept of it.
    pub fn keep(&mut self, place: &str, opened: &std::sync::Arc<Opened>) {
        self.forget(place);
        if opened.bytes.is_none() {
            return;
        }
        self.0.push((place.to_owned(), std::sync::Arc::clone(opened)));
        let size = |file: &(String, std::sync::Arc<Opened>)| file.1.bytes.as_ref().map_or(0, Vec::len);
        let mut all: usize = self.0.iter().map(size).sum();
        while all > KEPT_BYTES {
            all -= size(&self.0.remove(0));
        }
    }

    /// The file was written from here, or is gone.
    pub fn forget(&mut self, place: &str) {
        self.0.retain(|(kept, _)| kept != place);
    }
}

/// What the viewer shows of a file of `folder` at `path` as it was `opened` (`open`), the rest of it read with
/// `call(method, args)` (the files port): the fields of `viewedFile` past its place (`viewer`, `size`, `hash`, and `text`,
/// `from`, `cut` and `editable`, or `image`, `pdf` or `media`); a source's colours come by themselves (`colouring`). Long text is
/// read to its first 2 MiB unless `all` (Load all). A picture, a PDF, sound and video are kept under `cache` for the window
/// to draw and play; the version that is there from before is not read again.
pub async fn view<C, Fut>(folder: &str, path: &str, cache: Option<&Path>, all: bool, opened: &Opened, call: C) -> Result<Value, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let stat = &opened.stat;
    if stat["kind"] == "directory" {
        return Err("it is a folder, not a file".to_owned());
    }
    let size = stat["size"].as_u64().unwrap_or(0);
    let hash = stat["hash"].clone();
    let choice = choose_for(path, stat["mediaType"].as_str().unwrap_or("application/octet-stream"), size);
    let copy = match choice.viewer {
        Viewer::Image => Some(("image", "image")),
        Viewer::Pdf => Some(("pdf", "pdf")),
        Viewer::Audio => Some(("audio", "media")),
        Viewer::Video => Some(("video", "media")),
        _ => None,
    };
    let place = match copy {
        Some(_) => Some(version_place(cache.ok_or(NO_CACHE)?, folder, path, stat)),
        None => None,
    };
    let as_copy = |file: &Path| copy.map(|(viewer, field)| json!({ "viewer": viewer, "size": size, "hash": hash, field: file_url(file) }));
    if let Some(shown) = place.as_deref().filter(|file| is_kept(file, size)).and_then(as_copy) {
        return Ok(shown);
    }
    let bytes = match &opened.bytes {
        Some(bytes) => std::borrow::Cow::Borrowed(bytes.as_slice()),
        None => {
            let read = read_start(read_length(choice, size, all), |offset, length| {
                let read = call("read", read_args(folder, path, offset, length));
                async move { Chunk::from_result(&read.await?) }
            });
            std::borrow::Cow::Owned(read.await?.0)
        }
    };
    if let (Some(dir), Some(file)) = (cache, place) {
        put(dir, &file, &bytes).map_err(|_| NOT_KEPT)?;
        return Ok(as_copy(&file).unwrap_or_default());
    }
    let other = || json!({ "viewer": "other", "size": size, "hash": hash });
    Ok(match choice.viewer {
        Viewer::Table => {
            let cut = (bytes.len() as u64) < size;
            let Some((text, foreign)) = decode_table(&bytes, !cut) else { return Ok(other()) };
            json!({ "viewer": "table", "size": size, "hash": hash, "text": text, "cut": cut, "foreign": foreign,
                "editable": choice.editable && !cut && foreign.is_none() })
        }
        Viewer::Text | Viewer::Markdown | Viewer::Html | Viewer::Json | Viewer::Notebook => {
            let Some(text) = decode_text(&bytes, bytes.len() as u64 >= size) else { return Ok(other()) };
            let cut = (bytes.len() as u64) < size;
            // Only a file read whole is edited: a save writes the whole file.
            let editable = choice.editable && !cut;
            if choice.viewer == Viewer::Markdown {
                let from = path.rsplit_once('/').map_or("", |(dir, _)| dir);
                json!({ "viewer": "markdown", "size": size, "hash": hash, "text": text, "from": from, "cut": cut,
                    "editable": editable })
            } else {
                let viewer = match choice.viewer {
                    Viewer::Html => "html",
                    Viewer::Json => "json",
                    Viewer::Notebook => "notebook",
                    _ => "text",
                };
                json!({ "viewer": viewer, "size": size, "hash": hash, "text": text, "cut": cut,
                    "editable": editable })
            }
        }
        _ => other(),
    })
}

/// Whether a server lists what is in an archive.
pub const HAS_ARCHIVES: &str = "host.file-archives";
/// Whether a server makes pages of Office files.
pub const HAS_PAGES: &str = "host.file-pages";
/// Why an Office file has no pages, in the web's words (`PagesView.tsx`; `tools/previews.test.ts` holds them to it).
const WHY_NO_PAGES: &[(&str, &str)] = &[
    ("office", "Files of this kind are shown with LibreOffice, which is not installed on the app's computer."),
    ("wall", "Files of this kind are shown only when the app's computer runs Linux and has bubblewrap installed."),
    ("unreadable", "LibreOffice could not read this file: it may be damaged, or have a password."),
    ("too_long", "LibreOffice took longer than a minute over this file, so it was stopped."),
    ("too_large", "This file is larger than 50 MB, too large to make pages of."),
];

/// An Office file while the server makes its pages.
pub fn making_pages(path: &str) -> Value {
    json!({ "viewer": "pages", "sheets": office(path) == Some(true), "making": true })
}

/// The pages `id` (the server's name for them) of the Office file at `path`, as this computer has them.
fn pages_at(path: &str, id: &str, kept: &Path) -> Value {
    // The name begins with the hash of the file they are made of.
    json!({ "viewer": "pages", "sheets": office(path) == Some(true), "pages": id, "hash": id.split('-').next(), "pdf": file_url(kept) })
}

fn pages_place(cache: &Path, id: &str) -> Option<PathBuf> {
    let safe = !id.is_empty() && id.bytes().all(|letter| letter.is_ascii_hexdigit() || letter == b'-');
    safe.then(|| cache.join(id).join("pages.pdf"))
}

/// The pages that the file at `path` had when it was opened last, if this computer still has them.
pub fn pages_here(path: &str, id: &str, cache: &Path) -> Option<Value> {
    let kept = pages_place(cache, id)?;
    kept.exists().then(|| pages_at(path, id, &kept))
}

/// What the viewer shows of an Office file: its pages, as the server makes them now, read with `call(method, args)` (the
/// files port) and kept under `cache` by the server's name for them; or `why` there are none. The error is why it could not
/// be asked.
pub async fn pages<C, Fut>(folder: &str, path: &str, cache: Option<&Path>, call: C) -> Result<Value, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let made = call("pages", json!({ "folder": folder, "path": path })).await?;
    if made["state"] != "ready" {
        let reason = made["reason"].as_str().or(made["program"].as_str()).unwrap_or_default();
        let why = WHY_NO_PAGES.iter().find(|(name, _)| *name == reason).map_or("Its pages could not be made.", |(_, why)| why);
        return Ok(json!({ "viewer": "pages", "why": why }));
    }
    let (id, size) = (made["pages"].as_str().unwrap_or_default(), made["size"].as_u64().unwrap_or(0));
    let cache = cache.ok_or(NO_CACHE)?;
    let kept = pages_place(cache, id).ok_or("the answer named no pages")?;
    if !is_kept(&kept, size) {
        let (bytes, _) = read_start(size, |offset, length| {
            let read = call("readPages", json!({ "pages": id, "offset": offset, "length": length }));
            async move { Ok(Chunk { bytes: decoded(&read.await?)?, size, modified_ms: 0.0 }) }
        })
        .await?;
        if bytes.len() as u64 != size {
            return Err("they ended before their end".to_owned());
        }
        put(cache, &kept, &bytes).map_err(|_| NOT_KEPT)?;
    }
    Ok(pages_at(path, id, &kept))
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
pub async fn save<C, Fut>(folder: &str, path: &str, cache: &Path, at_once: bool, call: C) -> Result<String, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let opened = open(folder, path, CHUNK_BYTES, at_once, &call).await?;
    let size = opened.stat["size"].as_u64().unwrap_or(0);
    if size > SAVE_BYTES {
        return Err("it is over 100 MiB".to_owned());
    }
    let bytes = match opened.bytes {
        Some(bytes) => bytes,
        None => read_whole(folder, path, size, &call).await?,
    };
    let kept = keep(cache, folder, path, &bytes).map_err(|_| NOT_KEPT)?;
    file_url(&kept).ok_or_else(|| NOT_KEPT.to_owned())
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
