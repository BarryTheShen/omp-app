//! The pictures of chats' folders that a text shows on a line of their own (`qml/TextPicture.qml`), as the phone's
//! (`apps/native/src/pictures.ts`). Each stays on this computer with its size: seen once, it shows at once the next time,
//! in a box of the right height, and is only asked about whether it is still the same.

use crate::files::{self, Opened};
use crate::kept;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The pictures kept; the ones shown longest ago go first.
const KEPT: usize = 200;
/// A longer one opens with a click only.
pub const MOST_BYTES: u64 = 16 * 1024 * 1024;
/// One that comes back into view within this time is not asked about again.
const ASK_AGAIN: Duration = Duration::from_secs(60);

/// A picture here: its file's name in the pictures' folder, and its size in its own pixels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Picture {
    pub name: String,
    pub width: u32,
    pub height: u32,
}

/// Where they are kept, beside the viewer's files.
pub fn dir() -> Option<PathBuf> {
    Some(files::cache_dir()?.with_file_name("text-pictures"))
}

pub struct Pictures {
    dir: PathBuf,
    /// Each by its place (its server, folder and path), the one shown last at the end.
    all: Vec<(String, Picture)>,
    /// When each was last known to be the folder's own version.
    known: HashMap<String, Instant>,
}

impl Pictures {
    pub fn read(dir: PathBuf) -> Pictures {
        let all = serde_json::from_value(kept::read(&dir.join("list.json"))).unwrap_or_default();
        Pictures { dir, all, known: HashMap::new() }
    }

    /// The picture as it was shown last; None when it is not here.
    pub fn kept(&self, place: &str) -> Option<Picture> {
        let (_, picture) = self.all.iter().find(|(kept, _)| kept == place)?;
        self.dir.join(&picture.name).exists().then(|| picture.clone())
    }

    pub fn is_new(&self, place: &str) -> bool {
        self.known.get(place).is_some_and(|at| at.elapsed() < ASK_AGAIN)
    }

    /// The folder has this very version now.
    pub fn keep(&mut self, place: &str, picture: &Picture) {
        self.known.insert(place.to_owned(), Instant::now());
        if self.all.last().is_some_and(|(last, same)| last == place && same == picture) {
            return;
        }
        let mut gone: Vec<String> = Vec::new();
        self.all.retain(|(kept, before)| {
            if kept == place && before.name != picture.name {
                gone.push(before.name.clone());
            }
            kept != place
        });
        self.all.push((place.to_owned(), picture.clone()));
        let over = self.all.len().saturating_sub(KEPT);
        gone.extend(self.all.drain(..over).map(|(_, old)| old.name));
        for name in gone {
            let _ = std::fs::remove_file(self.dir.join(name));
        }
        kept::write(&self.dir.join("list.json"), &json!(self.all));
    }

    /// A picture as the window takes it: `{url, width, height}`.
    pub fn shown(&self, picture: &Picture) -> Value {
        json!({ "url": files::file_url(&self.dir.join(&picture.name)), "width": picture.width, "height": picture.height })
    }
}

/// The name of a version of the picture: another one is another file, which the window reads anew.
fn name_of(place: &str, path: &str, stat: &Value) -> String {
    let mut hasher = DefaultHasher::new();
    (place, stat["modifiedMs"].to_string(), stat["size"].to_string()).hash(&mut hasher);
    let extension = path.rsplit_once('.').map_or("", |(_, extension)| extension);
    format!("{:016x}.{extension}", hasher.finish())
}

/// Whether the folder still has the version that is `kept`, by its stat alone.
pub async fn is_same<C, Fut>(place: &str, folder: &str, path: &str, kept: &Picture, call: C) -> Result<bool, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let stat = call("stat", json!({ "folder": folder, "path": path })).await?;
    Ok(name_of(place, path, &stat) == kept.name)
}

/// The picture as `opened`, its rest read with `call` as the file panel reads one, written into `dir`. `size_of` tells a
/// picture's size as it is drawn, None for one that cannot be. The error is why it is not shown.
pub async fn load<C, Fut>(
    place: &str,
    folder: &str,
    path: &str,
    opened: &Opened,
    dir: &Path,
    size_of: impl Fn(&[u8]) -> Option<(u32, u32)>,
    call: C,
) -> Result<Picture, String>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let size = opened.stat["size"].as_u64().unwrap_or(0);
    if size > MOST_BYTES {
        return Err(format!("This picture is {} MB. Click to open it.", (size as f64 / 1024.0 / 1024.0).round()));
    }
    let bytes = match &opened.bytes {
        Some(bytes) => std::borrow::Cow::Borrowed(bytes.as_slice()),
        None => std::borrow::Cow::Owned(files::read_whole(folder, path, size, &call).await?),
    };
    let (width, height) = size_of(&bytes).ok_or("This file cannot be shown as a picture. Click to open it.")?;
    let name = name_of(place, path, &opened.stat);
    let write = || {
        std::fs::create_dir_all(dir)?;
        // Whole before it has its name.
        let part = dir.join(format!("{name}.new"));
        std::fs::write(&part, &bytes)?;
        std::fs::rename(&part, dir.join(&name))
    };
    write().map_err(|_| "It could not be kept on this computer. Click to open it.".to_owned())?;
    Ok(Picture { name, width, height })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omp-text-pictures-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn opened(size: u64, modified: u64, bytes: Option<&[u8]>) -> Opened {
        Opened { stat: json!({ "kind": "file", "size": size, "modifiedMs": modified }), bytes: bytes.map(<[u8]>::to_vec) }
    }

    async fn none(_: &'static str, _: Value) -> Result<Value, String> {
        Err("nothing was to be asked".to_owned())
    }

    #[tokio::test]
    async fn one_seen_before_is_there_with_its_size_until_the_folder_has_another() {
        let dir = dir("same");
        let first = load("p", "/w", "a/look.png", &opened(3, 1, Some(b"one")), &dir, |_| Some((640, 480)), none).await.unwrap();
        let mut pictures = Pictures::read(dir.clone());
        pictures.keep("p", &first);
        assert!(pictures.is_new("p"));
        assert_eq!(pictures.kept("p"), Some(first.clone()));
        assert_eq!(pictures.shown(&first)["width"], 640);

        let stat = |modified: u64| move |_: &'static str, _: Value| async move { Ok(json!({ "size": 3, "modifiedMs": modified })) };
        assert_eq!(is_same("p", "/w", "a/look.png", &first, stat(1)).await, Ok(true));
        assert_eq!(is_same("p", "/w", "a/look.png", &first, stat(2)).await, Ok(false));

        let second = load("p", "/w", "a/look.png", &opened(3, 2, Some(b"two")), &dir, |_| Some((64, 48)), none).await.unwrap();
        pictures.keep("p", &second);
        assert!(!dir.join(&first.name).exists(), "the version before is let go");
        assert_eq!(pictures.kept("p"), Some(second));
    }

    #[tokio::test]
    async fn one_too_long_or_not_a_picture_says_why() {
        let dir = dir("why");
        let long = load("p", "/w", "a.png", &opened(20 * 1024 * 1024, 1, None), &dir, |_| Some((1, 1)), none).await;
        assert_eq!(long, Err("This picture is 20 MB. Click to open it.".to_owned()));
        let words = load("p", "/w", "a.png", &opened(5, 1, Some(b"words")), &dir, |_| None, none).await;
        assert_eq!(words, Err("This file cannot be shown as a picture. Click to open it.".to_owned()));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    }

    #[test]
    fn the_ones_shown_longest_ago_go_first() {
        let dir = dir("oldest");
        let mut pictures = Pictures::read(dir.clone());
        for index in 0..=KEPT {
            let name = format!("{index}.png");
            std::fs::write(dir.join(&name), b"x").unwrap();
            pictures.keep(&index.to_string(), &Picture { name, width: 1, height: 1 });
        }
        assert!(!dir.join("0.png").exists());
        assert_eq!(pictures.kept("0"), None);
        assert!(pictures.kept("1").is_some());
    }
}
