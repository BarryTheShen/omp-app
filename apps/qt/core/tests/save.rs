//! Saving a file and the four ways out of a conflict (`save.rs`), the web's own cases (`panels/files/save.test.ts`)
//! against the files port in memory with the server's rules for the expected hash.

use std::cell::RefCell;
use std::collections::HashMap;
use std::future::{ready, Ready};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use omp_core::client::CallError;
use omp_core::protocol::AppError;
use omp_core::save::{conflict_copy_name, resolve_conflict, save_text, At, Choice, Disk, Outcome, Saved};
use serde_json::{json, Map, Value};

const NOTES: &str = "notes/a.md";

fn failure(code: &str) -> CallError {
    CallError::App(AppError { code: code.into(), message: code.into(), retryable: false, details: Map::new() })
}

/// A file's hash as the fake server gives it: any value that differs with the bytes does.
fn hash(bytes: &[u8]) -> String {
    format!("h:{}", String::from_utf8_lossy(bytes))
}

#[derive(Default)]
struct Fake {
    disk: HashMap<String, Vec<u8>>,
    /// Upload id → its path, what it expects (None: left out; Some(None): nothing there) and its bytes.
    uploads: HashMap<String, (String, Option<Option<String>>, Vec<u8>)>,
    next: u32,
}

impl Fake {
    fn with(files: &[(&str, &str)]) -> RefCell<Fake> {
        let disk = files.iter().map(|(path, text)| ((*path).to_owned(), text.as_bytes().to_vec())).collect();
        RefCell::new(Fake { disk, ..Fake::default() })
    }

    fn handle(&mut self, method: &str, args: Value) -> Result<Value, CallError> {
        let path = args["path"].as_str().unwrap_or_default().to_owned();
        match method {
            "stat" => {
                let bytes = self.disk.get(&path).ok_or_else(|| failure("not_found"))?;
                Ok(json!({ "kind": "file", "size": bytes.len(), "modifiedMs": 1, "hash": hash(bytes),
                    "mediaType": "text/markdown" }))
            }
            "read" => {
                let bytes = self.disk.get(&path).cloned().unwrap_or_default();
                let offset = args["offset"].as_u64().unwrap_or(0) as usize;
                let end = (offset + args["length"].as_u64().unwrap_or(0) as usize).min(bytes.len());
                let part = &bytes[offset.min(end)..end];
                Ok(json!({ "bytes": STANDARD.encode(part), "size": bytes.len(), "modifiedMs": 1 }))
            }
            "beginWrite" => {
                self.next += 1;
                let id = format!("u{}", self.next);
                let expected = args.get("expectedHash").map(|value| value.as_str().map(str::to_owned));
                self.uploads.insert(id.clone(), (path, expected, Vec::new()));
                Ok(json!({ "uploadId": id }))
            }
            "writeChunk" => {
                let upload = self.uploads.get_mut(args["uploadId"].as_str().unwrap()).ok_or_else(|| failure("gone"))?;
                upload.2.extend(STANDARD.decode(args["bytes"].as_str().unwrap()).unwrap());
                Ok(json!({ "received": upload.2.len() }))
            }
            "commit" => {
                let (path, expected, bytes) =
                    self.uploads.remove(args["uploadId"].as_str().unwrap()).ok_or_else(|| failure("gone"))?;
                let there = self.disk.get(&path);
                match (&expected, there) {
                    (Some(None), Some(_)) => return Err(failure("conflict")),
                    (Some(Some(want)), there) if there.map(|bytes| hash(bytes)).as_ref() != Some(want) => {
                        return Err(failure("conflict"));
                    }
                    _ => {}
                }
                let written = hash(&bytes);
                self.disk.insert(path, bytes);
                Ok(json!({ "hash": written }))
            }
            _ => Err(failure("unknown")),
        }
    }

    fn text(&self, path: &str) -> Option<String> {
        self.disk.get(path).map(|bytes| String::from_utf8_lossy(bytes).into_owned())
    }
}

fn port(fake: &RefCell<Fake>) -> impl Fn(&'static str, Value) -> Ready<Result<Value, CallError>> + '_ {
    move |method, args| ready(fake.borrow_mut().handle(method, args))
}

const AT: At = At { year: 2026, month: 11, day: 1, hour: 21, minute: 5 };

#[tokio::test]
async fn a_save_against_its_opened_hash_is_written_and_against_a_changed_file_is_a_conflict_writing_nothing() {
    let fake = Fake::with(&[(NOTES, "first")]);
    let call = port(&fake);
    let opened = hash(b"first");
    assert!(matches!(save_text(&call, "/work", NOTES, "mine", Some(&opened)).await, Ok(Saved::Saved(_))));
    assert_eq!(fake.borrow().text(NOTES).as_deref(), Some("mine"));
    fake.borrow_mut().disk.insert(NOTES.into(), b"theirs".to_vec());
    assert_eq!(save_text(&call, "/work", NOTES, "mine again", Some(&opened)).await, Ok(Saved::Conflict));
    assert_eq!(fake.borrow().text(NOTES).as_deref(), Some("theirs"));
    // A file deleted meanwhile is saved only while it is still gone.
    assert!(matches!(save_text(&call, "/work", "new.md", "made", None).await, Ok(Saved::Saved(_))));
    assert_eq!(save_text(&call, "/work", "new.md", "again", None).await, Ok(Saved::Conflict));
}

#[tokio::test]
async fn overwrite_puts_mine_on_disk_over_theirs() {
    let fake = Fake::with(&[(NOTES, "theirs")]);
    let outcome = resolve_conflict(Choice::Overwrite, &port(&fake), "/work", NOTES, "mine", AT).await.unwrap();
    assert!(matches!(outcome, Outcome::Overwritten { .. }));
    assert_eq!(fake.borrow().text(NOTES).as_deref(), Some("mine"));
}

#[tokio::test]
async fn save_as_copy_puts_mine_in_a_dated_copy_beside_it_and_leaves_theirs() {
    let fake = Fake::with(&[(NOTES, "theirs")]);
    let outcome = resolve_conflict(Choice::Copy, &port(&fake), "/work", NOTES, "mine", AT).await.unwrap();
    let copy = "notes/a (conflict 2026-11-01 2105).md";
    assert_eq!(
        outcome,
        Outcome::Copied { copy: copy.into(), disk: Disk { text: "theirs".into(), hash: Some(hash(b"theirs")) } }
    );
    assert_eq!(fake.borrow().text(copy).as_deref(), Some("mine"));
    assert_eq!(fake.borrow().text(NOTES).as_deref(), Some("theirs"));
}

#[tokio::test]
async fn discard_and_compare_give_back_the_disk_and_write_nothing() {
    let fake = Fake::with(&[(NOTES, "theirs")]);
    let theirs = Disk { text: "theirs".into(), hash: Some(hash(b"theirs")) };
    let call = port(&fake);
    assert_eq!(
        resolve_conflict(Choice::Discard, &call, "/work", NOTES, "mine", AT).await,
        Ok(Outcome::Discarded { disk: theirs.clone() })
    );
    assert_eq!(resolve_conflict(Choice::Compare, &call, "/work", NOTES, "mine", AT).await, Ok(Outcome::Compare { disk: theirs }));
    assert_eq!(fake.borrow().text(NOTES).as_deref(), Some("theirs"));
    // A file gone from disk reads as empty, with no hash: a merge saved against it makes it again.
    assert_eq!(
        resolve_conflict(Choice::Compare, &call, "/work", "gone.md", "mine", AT).await,
        Ok(Outcome::Compare { disk: Disk { text: String::new(), hash: None } })
    );
}

#[test]
fn a_conflict_copy_is_named_as_the_web_names_it() {
    assert_eq!(conflict_copy_name("a.md", AT), "a (conflict 2026-11-01 2105).md");
    assert_eq!(conflict_copy_name("archive.tar.gz", AT), "archive.tar (conflict 2026-11-01 2105).gz");
    assert_eq!(conflict_copy_name(".env", AT), ".env (conflict 2026-11-01 2105)");
    assert_eq!(conflict_copy_name("Makefile", At { year: 2027, month: 1, day: 9, hour: 7, minute: 0 }), "Makefile (conflict 2027-01-09 0700)");
}
