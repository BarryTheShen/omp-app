//! The pictures and files that stand in each message box, a chat's or one of Workbench's, kept on this computer as its text
//! is (`drafts.rs`; the web's `apps/ui/src/chat/keptBoxes.ts`): the app quit, the text came back naming pictures that were
//! gone. One file says what each box holds, and each picture has a file of its own, which goes with the last box that
//! holds it. What was not sent for 30 days goes, and past 64 MB the boxes touched longest ago give up their pictures.

use crate::kept;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use std::sync::Mutex;

const KEPT_FOR_MS: u64 = 30 * 24 * 60 * 60_000;
/// All boxes' pictures together, in bytes.
const MOST_BYTES: u64 = 64 * 1024 * 1024;
/// One box is written at a time: they share the file that says what each holds.
static KEEPING: Mutex<()> = Mutex::new(());

/// A picture of a box: its base64 is in the file `id` (`put`).
#[derive(Clone, Debug, PartialEq)]
pub struct KeptPicture {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub bytes: u64,
}

/// A file of a box.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct KeptFile {
    pub name: String,
    pub size: String,
    /// The folder of the server it is in; none while it is not up.
    pub folder: Option<String>,
    /// It went up from this box: taken out of it, it leaves the folder too.
    pub own: bool,
    /// Where it is on this computer.
    pub path: Option<String>,
    /// It is not up yet, or could not get there.
    pub waits: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct KeptBox {
    pub pictures: Vec<KeptPicture>,
    pub files: Vec<KeptFile>,
}

impl KeptBox {
    pub fn is_empty(&self) -> bool {
        self.pictures.is_empty() && self.files.is_empty()
    }

    fn of(kept: &Value) -> KeptBox {
        let text = |one: &Value, key: &str| one[key].as_str().map(str::to_owned);
        let all = |key: &str| kept[key].as_array().into_iter().flatten();
        let pictures = all("pictures").filter_map(|one| {
            Some(KeptPicture { id: text(one, "id")?, name: text(one, "name")?, mime: text(one, "mime")?, bytes: one["bytes"].as_u64()? })
        });
        let files = all("files").filter_map(|one| {
            Some(KeptFile {
                name: text(one, "name")?,
                size: text(one, "size")?,
                folder: text(one, "folder"),
                own: one["own"] == true,
                path: text(one, "path"),
                waits: one["waits"] == true,
            })
        });
        KeptBox { pictures: pictures.collect(), files: files.collect() }
    }

    fn json(&self, at: u64) -> Value {
        let picture = |one: &KeptPicture| json!({ "id": one.id, "name": one.name, "mime": one.mime, "bytes": one.bytes });
        let file = |one: &KeptFile| {
            json!({ "name": one.name, "size": one.size, "folder": one.folder, "own": one.own, "path": one.path, "waits": one.waits })
        };
        json!({
            "at": at,
            "pictures": self.pictures.iter().map(picture).collect::<Vec<_>>(),
            "files": self.files.iter().map(file).collect::<Vec<_>>(),
        })
    }
}

/// What a picture's file is called: by all of it, so that one in two boxes is one file.
pub fn picture_id(data: &str) -> String {
    let mut hasher = DefaultHasher::new();
    data.hash(&mut hasher);
    format!("{:016x}-{}", hasher.finish(), data.len())
}

pub struct KeptBoxes {
    dir: PathBuf,
    most_bytes: u64,
}

impl KeptBoxes {
    pub fn here() -> Option<KeptBoxes> {
        kept::state_file("boxes").map(KeptBoxes::in_dir)
    }

    pub fn in_dir(dir: PathBuf) -> KeptBoxes {
        KeptBoxes { dir, most_bytes: MOST_BYTES }
    }

    fn list_file(&self) -> PathBuf {
        self.dir.join("boxes.json")
    }

    fn picture_file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.txt"))
    }

    fn list(&self) -> Map<String, Value> {
        match kept::read(&self.list_file()) {
            Value::Object(list) => list,
            _ => Map::new(),
        }
    }

    /// Keeps a picture's base64, before the box that has it (`keep`); what it goes by.
    pub fn put(&self, data: &str) -> String {
        let id = picture_id(data);
        kept::write_text(&self.picture_file(&id), data.to_owned());
        id
    }

    /// The box of `server` with these names holds this now. With nothing in it, it is forgotten.
    pub fn keep(&self, server: &str, names: &[String], holds: &KeptBox, now: u64) {
        let _one = KEEPING.lock().unwrap();
        let mut list = self.list();
        if holds.is_empty() && !names.iter().any(|name| list.contains_key(&place(server, name))) {
            return;
        }
        let before = pictures_of(&list);
        for name in names {
            let place = place(server, name);
            if holds.is_empty() {
                list.remove(&place);
            } else {
                list.insert(place, holds.json(now));
            }
        }
        list.retain(|_, kept| now.saturating_sub(kept["at"].as_u64().unwrap_or(0)) <= KEPT_FOR_MS);
        self.make_room(&mut list);
        let after = pictures_of(&list);
        if list.is_empty() {
            kept::forget(&self.list_file());
        } else {
            kept::write(&self.list_file(), &Value::Object(list));
        }
        let own: HashSet<String> = holds.pictures.iter().map(|picture| picture.id.clone()).collect();
        for id in before.union(&own).filter(|id| !after.contains(*id)) {
            kept::forget(&self.picture_file(id));
        }
    }

    /// When the box `name` of `server` was last kept, in ms since 1970; none while it holds nothing.
    pub fn kept_at(&self, server: &str, name: &str) -> Option<u64> {
        self.list().get(&place(server, name)).map(|kept| kept["at"].as_u64().unwrap_or(0))
    }

    /// What the box `from` of `server` holds is in the box `to` from now on.
    pub fn rename(&self, server: &str, from: &str, to: &str) {
        let _one = KEEPING.lock().unwrap();
        let mut list = self.list();
        if let Some(kept) = list.remove(&place(server, from)) {
            list.insert(place(server, to), kept);
            kept::write(&self.list_file(), &Value::Object(list));
        }
    }

    /// Lets go of the pictures no box has: of an app that ended between a picture and its box.
    pub fn tidy(&self) {
        let _one = KEEPING.lock().unwrap();
        let held = pictures_of(&self.list());
        for file in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            let path = file.path();
            let id = path.file_stem().and_then(|name| name.to_str()).unwrap_or_default();
            if path.extension().is_some_and(|ending| ending == "txt") && !held.contains(id) {
                kept::forget(&path);
            }
        }
    }

    /// Past the limit the boxes touched longest ago give up their pictures; their files stay.
    fn make_room(&self, list: &mut Map<String, Value>) {
        let mut boxes: Vec<(u64, String)> =
            list.iter().map(|(name, kept)| (kept["at"].as_u64().unwrap_or(0), name.clone())).collect();
        boxes.sort_by(|one, other| other.cmp(one));
        let (mut counted, mut bytes) = (HashSet::new(), 0);
        for (_, name) in boxes {
            let pictures = KeptBox::of(&list[&name]).pictures;
            bytes += pictures.iter().filter(|picture| counted.insert(picture.id.clone())).map(|picture| picture.bytes).sum::<u64>();
            if bytes > self.most_bytes {
                list[&name]["pictures"] = json!([]);
            }
        }
    }

    /// What was kept of the box `name` of `server`, each picture with its base64; one whose file is gone is left out.
    pub fn load(&self, server: &str, name: &str) -> Option<(KeptBox, Vec<String>)> {
        let mut holds = KeptBox::of(self.list().get(&place(server, name))?);
        let mut data = Vec::new();
        holds.pictures.retain(|picture| match kept::text(&self.picture_file(&picture.id)) {
            Some(text) => {
                data.push(text);
                true
            }
            None => false,
        });
        Some((holds, data))
    }
}

fn place(server: &str, name: &str) -> String {
    format!("{server} {name}")
}

fn pictures_of(list: &Map<String, Value>) -> HashSet<String> {
    list.values().flat_map(|kept| KeptBox::of(kept).pictures).map(|picture| picture.id).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const HERE: &str = "https://here.test";

    fn picture(letter: &str, bytes: u64) -> (KeptPicture, String) {
        let data = letter.repeat(20);
        (KeptPicture { id: picture_id(&data), name: format!("{letter}.png"), mime: "image/png".into(), bytes }, data)
    }

    struct Boxes {
        kept: KeptBoxes,
        dir: PathBuf,
    }

    impl Boxes {
        fn new(name: &str) -> Boxes {
            let dir = std::env::temp_dir().join(format!("omp-kept-boxes-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Boxes { kept: KeptBoxes { dir: dir.clone(), most_bytes: 100 }, dir }
        }

        fn keep(&self, name: &str, pictures: &[&(KeptPicture, String)], files: &[KeptFile], now: u64) {
            for (picture, data) in pictures {
                assert_eq!(self.kept.put(data), picture.id);
            }
            let holds = KeptBox { pictures: pictures.iter().map(|one| one.0.clone()).collect(), files: files.to_vec() };
            self.kept.keep(HERE, &[name.to_owned()], &holds, now);
        }

        /// The names of the pictures and files that come back.
        fn back(&self, name: &str) -> Option<(Vec<String>, Vec<String>)> {
            let (holds, data) = self.kept.load(HERE, name)?;
            assert_eq!(holds.pictures.len(), data.len());
            Some((holds.pictures.into_iter().map(|one| one.name).collect(), holds.files.into_iter().map(|one| one.name).collect()))
        }

        fn on_disk(&self) -> usize {
            kept::settle();
            std::fs::read_dir(&self.dir).map_or(0, |files| files.count())
        }
    }

    impl Drop for Boxes {
        fn drop(&mut self) {
            kept::settle();
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn a_box_comes_back_in_its_order_until_it_is_empty_and_nothing_stays_on_the_disk() {
        let boxes = Boxes::new("order");
        let (a, b) = (picture("a", 10), picture("b", 10));
        let file = KeptFile {
            name: "notes.txt".into(),
            size: "4 B".into(),
            folder: Some("/chat".into()),
            own: true,
            path: Some("/home/notes.txt".into()),
            waits: true,
        };
        boxes.keep("chat-1", &[&b, &a], &[file.clone()], 1);
        let (holds, data) = boxes.kept.load(HERE, "chat-1").unwrap();
        assert_eq!((holds.pictures, data), (vec![b.0.clone(), a.0.clone()], vec![b.1.clone(), a.1.clone()]));
        assert_eq!(holds.files, [file]);
        assert_eq!(boxes.kept.load("https://other.test", "chat-1"), None);
        // One picture in two boxes: it stays as long as one of them holds it.
        boxes.keep("reply:t1", &[&a], &[], 2);
        assert_eq!(boxes.on_disk(), 3);
        boxes.keep("chat-1", &[], &[], 3);
        assert_eq!(boxes.back("chat-1"), None);
        assert_eq!(boxes.back("reply:t1").unwrap().0, ["a.png"]);
        assert_eq!(boxes.on_disk(), 2);
        boxes.kept.rename(HERE, "reply:t1", "new-chat");
        assert_eq!((boxes.kept.kept_at(HERE, "reply:t1"), boxes.kept.kept_at(HERE, "new-chat")), (None, Some(2)));
        assert_eq!((boxes.back("reply:t1"), boxes.back("new-chat").unwrap().0), (None, vec!["a.png".to_owned()]));
        boxes.kept.rename(HERE, "new-chat", "reply:t1");
        assert_eq!(boxes.on_disk(), 2);
        // A picture that never came into a box.
        boxes.kept.put("left over");
        assert_eq!(boxes.on_disk(), 3);
        boxes.kept.tidy();
        assert_eq!(boxes.on_disk(), 2);
        boxes.keep("reply:t1", &[], &[], 4);
        assert_eq!(boxes.on_disk(), 0);
    }

    #[test]
    fn past_the_limit_the_box_touched_longest_ago_gives_up_its_pictures_and_an_old_one_goes_whole() {
        let boxes = Boxes::new("limit");
        let (a, b, c) = (picture("a", 40), picture("b", 40), picture("c", 40));
        let file = KeptFile { name: "notes.txt".into(), ..KeptFile::default() };
        boxes.keep("first", &[&a], &[file], 1);
        boxes.keep("second", &[&b], &[], 2);
        boxes.keep("third", &[&c], &[], 3);
        assert_eq!(boxes.back("first"), Some((vec![], vec!["notes.txt".to_owned()])));
        assert_eq!(boxes.back("second").unwrap().0, ["b.png"]);
        assert_eq!(boxes.back("third").unwrap().0, ["c.png"]);
        assert_eq!(boxes.on_disk(), 3);
        boxes.keep("fourth", &[&a], &[], KEPT_FOR_MS + 3);
        assert_eq!((boxes.back("first"), boxes.back("second")), (None, None));
        assert_eq!(boxes.back("third").unwrap().0, ["c.png"]);
    }
}
