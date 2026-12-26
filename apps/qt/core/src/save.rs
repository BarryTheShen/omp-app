//! Saving an open text file, as the web's (`panels/files/save.ts`, #2782): a save carries the hash the file had when it
//! was opened, so a file changed on disk since then is never overwritten silently; the conflict is the person's to
//! settle, one of four ways.

use std::future::Future;

use serde_json::{json, Value};

use crate::client::CallError;
use crate::files;
use crate::upload::{self, Expect, WriteFailure};

#[derive(Debug, Clone, PartialEq)]
pub enum Saved {
    /// Written: the file's new hash.
    Saved(String),
    /// The file changed on disk since it was opened (or is there now, when it was not); nothing was written.
    Conflict,
}

/// Saves `text` to `path` with `call(method, args)` on the files port; `expected` None for a file that must not exist
/// yet (one deleted on disk meanwhile).
pub async fn save_text<C, Fut>(
    call: &C,
    folder: &str,
    path: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<Saved, WriteFailure>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, CallError>>,
{
    let expect = expected.map_or(Expect::Absent, |hash| Expect::Hash(hash.to_owned()));
    let mut bytes = std::io::Cursor::new(text.as_bytes());
    match upload::write_file(call, folder, path, &mut bytes, text.len() as u64, &expect, |_| (), || false).await {
        Ok(hash) => Ok(Saved::Saved(hash)),
        Err(failure) if failure.code == "conflict" => Ok(Saved::Conflict),
        Err(failure) => Err(failure),
    }
}

/// The four ways out of "This file changed since you opened it".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Choice {
    Compare,
    Overwrite,
    Copy,
    Discard,
}

impl Choice {
    /// The choice by the web's name for it (`ConflictChoice`).
    pub fn named(name: &str) -> Option<Choice> {
        match name {
            "compare" => Some(Choice::Compare),
            "overwrite" => Some(Choice::Overwrite),
            "copy" => Some(Choice::Copy),
            "discard" => Some(Choice::Discard),
            _ => None,
        }
    }
}

/// The disk's text and hash now: empty and None when the file is gone.
#[derive(Debug, Clone, PartialEq)]
pub struct Disk {
    pub text: String,
    pub hash: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// Overwrite: the person's text is on disk now.
    Overwritten { hash: String },
    /// Save as copy: the person's text went to a copy beside it; the open file is the disk's again.
    Copied { copy: String, disk: Disk },
    /// Discard mine: the disk's text replaces the person's.
    Discarded { disk: Disk },
    /// Compare: the disk's text and hash, for a merge saved against that hash.
    Compare { disk: Disk },
}

/// A minute in the reader's own time, for a conflict copy's name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct At {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
}

impl At {
    /// Now, in this computer's time zone.
    pub fn now() -> At {
        // SAFETY: `time` with a null pointer only returns the time; `localtime_r` writes only into the `tm` given.
        let tm = unsafe {
            let now = libc::time(std::ptr::null_mut());
            let mut tm: libc::tm = std::mem::zeroed();
            libc::localtime_r(&now, &mut tm);
            tm
        };
        At {
            year: tm.tm_year + 1900,
            month: (tm.tm_mon + 1) as u32,
            day: tm.tm_mday as u32,
            hour: tm.tm_hour as u32,
            minute: tm.tm_min as u32,
        }
    }
}

/// `name` split before its extension (`names.ts` `split`): a dotfile or a name with no dot has none.
fn split(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    }
}

/// "Save as copy" after a conflict (`conflictCopyName`): `name (conflict YYYY-MM-DD HHMM).ext`.
pub fn conflict_copy_name(name: &str, at: At) -> String {
    let (stem, extension) = split(name);
    format!(
        "{stem} (conflict {:04}-{:02}-{:02} {:02}{:02}){extension}",
        at.year, at.month, at.day, at.hour, at.minute
    )
}

async fn disk<C, Fut>(call: &C, folder: &str, path: &str) -> Result<Disk, WriteFailure>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, CallError>>,
{
    let gone = Disk { text: String::new(), hash: None };
    let stat = match call("stat", json!({ "folder": folder, "path": path })).await {
        Ok(stat) => stat,
        Err(CallError::App(error)) if error.code == "not_found" => return Ok(gone),
        Err(error) => return Err(WriteFailure::of(error)),
    };
    let read = |method: &'static str, args: Value| {
        let answer = call(method, args);
        async move { answer.await.map_err(|error| error.to_string()) }
    };
    let bytes = files::read_whole(folder, path, stat["size"].as_u64().unwrap_or(0), &read)
        .await
        .map_err(WriteFailure::local)?;
    Ok(Disk { text: String::from_utf8_lossy(&bytes).into_owned(), hash: stat["hash"].as_str().map(str::to_owned) })
}

/// Settles a conflict on `path` the way the person chose, with their text `mine`; `at` names a copy.
pub async fn resolve_conflict<C, Fut>(
    choice: Choice,
    call: &C,
    folder: &str,
    path: &str,
    mine: &str,
    at: At,
) -> Result<Outcome, WriteFailure>
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: Future<Output = Result<Value, CallError>>,
{
    let mut bytes = std::io::Cursor::new(mine.as_bytes());
    let size = mine.len() as u64;
    match choice {
        Choice::Overwrite => {
            let hash = upload::write_file(call, folder, path, &mut bytes, size, &Expect::Any, |_| (), || false).await?;
            Ok(Outcome::Overwritten { hash })
        }
        Choice::Copy => {
            let (directory, name) = path.rsplit_once('/').map_or(("", path), |(directory, name)| (directory, name));
            let copy_name = conflict_copy_name(name, at);
            let copy = if directory.is_empty() { copy_name } else { format!("{directory}/{copy_name}") };
            upload::write_file(call, folder, &copy, &mut bytes, size, &Expect::Absent, |_| (), || false).await?;
            Ok(Outcome::Copied { copy, disk: disk(call, folder, path).await? })
        }
        Choice::Discard => Ok(Outcome::Discarded { disk: disk(call, folder, path).await? }),
        Choice::Compare => Ok(Outcome::Compare { disk: disk(call, folder, path).await? }),
    }
}
