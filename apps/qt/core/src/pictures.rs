//! A picture that goes with a message (`apps/ui/src/chat/attachments.ts`): its type by its name, its size in pixels and
//! the base64 omp gets; and a sent picture written once to the app's cache, so the transcript shows it from a file
//! rather than as megabytes of text in the list it draws.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

/// The pictures one message may carry, in bytes (`MAX_IMAGE_BYTES`: the connection takes 16 MB a message, and base64
/// makes the bytes a third larger).
pub const MAX_IMAGE_BYTES: u64 = 10 * 1024 * 1024;

/// The largest file a message takes, in bytes: the server's upload limit (`MAX_FILE_BYTES`).
pub const MAX_FILE_BYTES: u64 = 100 * 1024 * 1024;

/// A picture's type by its name's extension, for the types omp's models read (`desktop/bridge.ts` `PICTURE_TYPES`).
pub fn picture_type(name: &str) -> Option<&'static str> {
    let (_, extension) = name.rsplit_once('.')?;
    match extension.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn extension_of(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "bin",
    }
}

/// A picture as it goes with a message: omp's image block (`{type: "image", data, mimeType}`), its size in bytes, and
/// its size in pixels when its header reads.
#[derive(Clone, Debug, PartialEq)]
pub struct Picture {
    pub mime: String,
    pub data: String,
    pub bytes: u64,
    pub size: Option<(u32, u32)>,
}

impl Picture {
    pub fn new(mime: &str, bytes: &[u8]) -> Self {
        let size = imagesize::blob_size(bytes).ok().and_then(|size| {
            Some((u32::try_from(size.width).ok()?, u32::try_from(size.height).ok()?))
        });
        Picture { mime: mime.to_owned(), data: STANDARD.encode(bytes), bytes: bytes.len() as u64, size }
    }

    /// A picture given back by omp as its image block's base64 (an edited message's, Stop's queue).
    pub fn from_base64(mime: &str, data: &str) -> Self {
        let bytes = STANDARD.decode(data).unwrap_or_default();
        let size = imagesize::blob_size(&bytes).ok().and_then(|size| {
            Some((u32::try_from(size.width).ok()?, u32::try_from(size.height).ok()?))
        });
        Picture { mime: mime.to_owned(), data: data.to_owned(), bytes: bytes.len() as u64, size }
    }

    /// omp's image block.
    pub fn block(&self) -> serde_json::Value {
        serde_json::json!({ "type": "image", "data": self.data, "mimeType": self.mime })
    }
}

/// The bytes of a picture's base64.
pub fn bytes_of(data: &str) -> Option<Vec<u8>> {
    STANDARD.decode(data).ok()
}

/// The most pictures one Workbench message carries, and their bytes together (`A0.workThreads`
/// `WORK_THREAD_IMAGES_MAX`, `WORK_THREAD_IMAGE_BYTES_MAX`).
pub const THREAD_PICTURES_MAX: usize = 8;
pub const THREAD_PICTURE_BYTES_MAX: u64 = 10 * 1024 * 1024;

/// Whether a file of `size` bytes goes with a Workbench message as a picture, after the `held` pictures of `held_bytes`
/// its box has: its type, or why not.
pub fn thread_picture(name: &str, size: u64, held: usize, held_bytes: u64) -> Result<&'static str, String> {
    let mime = picture_type(name).ok_or_else(|| format!("{name} is not a picture: PNG, JPEG, GIF or WebP."))?;
    if held >= THREAD_PICTURES_MAX {
        return Err(format!("A message in a thread takes at most {THREAD_PICTURES_MAX} pictures."));
    }
    if held_bytes + size > THREAD_PICTURE_BYTES_MAX {
        return Err(format!("{name} is not added: a message's pictures take at most 10 MB together."));
    }
    Ok(mime)
}

/// Where sent pictures are kept: `$XDG_CACHE_HOME/omp-desktop/pictures`, else `~/.cache/omp-desktop/pictures`.
pub fn cache_dir() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CACHE_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".cache")))?;
    Some(base.join("omp-desktop").join("pictures"))
}

/// What tells two pictures apart without reading all of one: its type, its length and evenly spaced pieces of it. The
/// transcript is drawn again at each change, and a picture is read whole only the first time.
fn fingerprint(mime: &str, data: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    mime.hash(&mut hasher);
    data.len().hash(&mut hasher);
    let bytes = data.as_bytes();
    let pieces = 256.min(bytes.len().max(1));
    for piece in 0..pieces {
        let at = piece * bytes.len() / pieces;
        bytes[at..(at + 64).min(bytes.len())].hash(&mut hasher);
    }
    bytes[bytes.len().saturating_sub(256)..].hash(&mut hasher);
    hasher.finish()
}

static SAVED: LazyLock<Mutex<HashMap<(u64, String), PathBuf>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// The file of a sent picture (base64 `data` of type `mime`) in `dir`, written the first time it is asked for; None
/// when its data does not decode or the file cannot be written.
pub fn saved_in(dir: &Path, mime: &str, data: &str) -> Option<PathBuf> {
    let key = (fingerprint(mime, data), dir.display().to_string());
    if let Some(path) = SAVED.lock().unwrap().get(&key) {
        return Some(path.clone());
    }
    let bytes = STANDARD.decode(data).ok()?;
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    let path = dir.join(format!("{:016x}-{}.{}", hasher.finish(), bytes.len(), extension_of(mime)));
    if !path.exists() {
        std::fs::create_dir_all(dir).ok()?;
        // Written beside it, then moved in: a half-written picture never shows.
        let partial = path.with_extension("partial");
        std::fs::write(&partial, &bytes).ok()?;
        std::fs::rename(&partial, &path).ok()?;
    }
    SAVED.lock().unwrap().insert(key, path.clone());
    Some(path)
}

/// As [`saved_in`], in the app's cache.
pub fn saved(mime: &str, data: &str) -> Option<PathBuf> {
    saved_in(&cache_dir()?, mime, data)
}

/// As [`saved`], as the `file://` address QML shows it from.
pub fn saved_url(mime: &str, data: &str) -> Option<String> {
    url::Url::from_file_path(saved(mime, data)?).ok().map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 2x3 PNG.
    const PNG: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
        0x02, 0x00, 0x00, 0x00, 0x03, 0x08, 0x02, 0x00, 0x00, 0x00, 0x12, 0x16, 0xf1, 0x4d,
    ];

    #[test]
    fn a_pictures_type_comes_from_its_name() {
        assert_eq!(picture_type("Screenshot.PNG"), Some("image/png"));
        assert_eq!(picture_type("a.jpeg"), Some("image/jpeg"));
        assert_eq!(picture_type("a.JPG"), Some("image/jpeg"));
        assert_eq!(picture_type("cat.gif"), Some("image/gif"));
        assert_eq!(picture_type("x.webp"), Some("image/webp"));
        assert_eq!(picture_type("notes.pdf"), None);
        assert_eq!(picture_type("png"), None);
        assert_eq!(picture_type("image.svg"), None);
    }

    #[test]
    fn a_thread_message_takes_eight_pictures_of_ten_megabytes_together() {
        assert_eq!(thread_picture("a.png", 100, 0, 0), Ok("image/png"));
        assert_eq!(thread_picture("a.png", 100, 7, 0), Ok("image/png"));
        assert!(thread_picture("a.png", 100, 8, 0).unwrap_err().contains("at most 8"));
        assert_eq!(thread_picture("a.png", 4 * 1024 * 1024, 1, 6 * 1024 * 1024), Ok("image/png"));
        assert!(thread_picture("a.png", 4 * 1024 * 1024 + 1, 1, 6 * 1024 * 1024).unwrap_err().contains("10 MB"));
        assert!(thread_picture("notes.pdf", 100, 0, 0).unwrap_err().contains("not a picture"));
    }

    #[test]
    fn a_picture_goes_as_omps_image_block_with_its_size() {
        let picture = Picture::new("image/png", PNG);
        assert_eq!(picture.size, Some((2, 3)));
        assert_eq!(picture.bytes, PNG.len() as u64);
        assert_eq!(picture.block()["type"], "image");
        assert_eq!(picture.block()["mimeType"], "image/png");
        assert_eq!(STANDARD.decode(picture.block()["data"].as_str().unwrap()).unwrap(), PNG);
        assert_eq!(Picture::new("image/png", b"not a picture").size, None);
    }

    #[test]
    fn a_sent_picture_is_written_once_and_found_again() {
        let dir = std::env::temp_dir().join(format!("omp-desktop-pictures-{}", std::process::id()));
        let data = STANDARD.encode(PNG);
        let path = saved_in(&dir, "image/png", &data).expect("written");
        assert_eq!(path.extension().and_then(|e| e.to_str()), Some("png"));
        assert_eq!(std::fs::read(&path).unwrap(), PNG);
        assert_eq!(saved_in(&dir, "image/png", &data), Some(path.clone()));
        // Another picture of the same length is another file.
        let mut other = PNG.to_vec();
        other[20] = 0x09;
        let other_path = saved_in(&dir, "image/png", &STANDARD.encode(&other)).expect("written");
        assert_ne!(other_path, path);
        assert_eq!(saved_in(&dir, "image/png", "%%% not base64"), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
