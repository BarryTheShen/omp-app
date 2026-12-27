//! What a table (CSV, TSV), JSON, a notebook and an archive hold, for the viewer: read as the web app reads them, by the web's
//! own code (`previews/reader.js`, made by `tools/reader-qt.ts`), in a QuickJS engine on a thread of its own. The window
//! never waits for it, and gets only what it shows: the first 5,000 rows of a table, its fields cut to their cells.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
use std::sync::mpsc::{channel, Sender};
use std::sync::Arc;
use std::thread;

use base64::Engine;
use rquickjs::{Context, Function, Runtime};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use crate::files;

const READER: &str = include_str!("previews/reader.js");
/// The most memory the engine may use: 20 MB of text take 40 of it, and what is read from them.
const MEMORY: usize = 512 * 1024 * 1024;
/// An archive may have hundreds of folders in one another, a notebook's outputs as many lists.
const STACK: usize = 8 * 1024 * 1024;
const NOT_READ: &str = "it could not be read";
/// What it says of a text that is not what its file's name says.
pub const UNREAD: &str = r#"{"unread":true}"#;

struct Job {
    what: &'static str,
    text: Arc<str>,
    how: String,
    answer: oneshot::Sender<Result<String, String>>,
}

/// The engine. It holds the table it read last, whose order may be asked for; dropped, it ends.
pub struct Reader {
    jobs: Sender<Job>,
}

impl Default for Reader {
    fn default() -> Reader {
        let (jobs, inbox) = channel::<Job>();
        // Without a thread or an engine the inbox goes, and with it each question's answer: `read` says so.
        let _ = thread::Builder::new().name("previews".into()).stack_size(STACK + 1024 * 1024).spawn(move || {
            let Ok(runtime) = Runtime::new() else { return };
            runtime.set_memory_limit(MEMORY);
            runtime.set_max_stack_size(STACK);
            let Ok(context) = Context::full(&runtime) else { return };
            if context.with(|ctx| ctx.eval::<(), _>(READER)).is_err() {
                return;
            }
            while let Ok(Job { what, text, how, answer }) = inbox.recv() {
                let read = context.with(|ctx| -> rquickjs::Result<String> {
                    let text = rquickjs::String::from_str(ctx.clone(), &text)?;
                    ctx.globals().get::<_, Function>("read")?.call((what, text, how))
                });
                let _ = answer.send(read.map_err(|_| NOT_READ.to_owned()));
            }
        });
        Reader { jobs }
    }
}

impl Reader {
    /// What `readers[what]` (`tools/reader.ts`) says of `text`, as JSON.
    async fn read(&self, what: &'static str, text: Arc<str>, how: Value) -> Result<String, String> {
        let (answer, said) = oneshot::channel();
        let _ = self.jobs.send(Job { what, text, how: how.to_string(), answer });
        said.await.unwrap_or_else(|_| Err(NOT_READ.to_owned()))
    }

    /// A table's columns and first rows; `cut`: the text is only the file's first part.
    pub async fn table(&self, path: &str, text: Arc<str>, cut: bool) -> Result<String, String> {
        let tabs = files::ending_of(path) == "tsv";
        self.read("table", text, json!({ "tabs": tabs, "partial": cut })).await
    }

    /// Where the rows of the table it read stand in the file, in the order of one column.
    pub async fn order(&self, column: i32, down: bool) -> Result<String, String> {
        self.read("order", "".into(), json!({ "column": column, "down": down })).await
    }

    /// The lines of a JSON text, and which of them begin an object or a list (`json.ts`); of a file with a value on each of
    /// its lines the lines of all of them.
    pub async fn json(&self, path: &str, text: Arc<str>) -> Result<String, String> {
        let each = matches!(files::ending_of(path).as_str(), "jsonl" | "ndjson");
        self.read("json", text, json!({ "each": each })).await
    }

    /// A notebook's cells; their pictures are kept under `cache` for the window to draw.
    pub async fn notebook(&self, text: Arc<str>, cache: Option<&Path>) -> Result<String, String> {
        let read = self.read("notebook", Arc::clone(&text), Value::Null).await?;
        let mut notebook: Value = serde_json::from_str(&read).map_err(|_| NOT_READ)?;
        if let (Some(cache), Some(pictures)) = (cache, notebook.get_mut("pictures").and_then(Value::as_array_mut)) {
            let mut hasher = DefaultHasher::new();
            text.hash(&mut hasher);
            keep_pictures(&cache.join(format!("{:016x}", hasher.finish())), pictures);
        }
        Ok(notebook.to_string())
    }

    /// An archive's names, as its server listed them.
    pub async fn archive(&self, listed: &Value) -> Result<String, String> {
        self.read("archive", listed.to_string().into(), Value::Null).await
    }
}

/// Writes pictures (`data:` addresses) into `place`, and in their stead `[address, width, height]` of their files. One that
/// could not be written keeps its address, one of unknown size has 0.
fn keep_pictures(place: &Path, pictures: &mut [Value]) {
    let mut last = None;
    for (at, picture) in pictures.iter_mut().enumerate() {
        let Some((kind, bytes)) = picture.as_str().and_then(picture_bytes) else { continue };
        let (width, height) = imagesize::blob_size(&bytes).map_or((0, 0), |size| (size.width, size.height));
        *picture = json!([picture, width, height]);
        let file = place.join(format!("{at}.{kind}"));
        if !files::is_kept(&file, bytes.len() as u64) {
            let written = std::fs::create_dir_all(place).and_then(|()| std::fs::write(&file, bytes));
            if written.is_err() {
                continue;
            }
        }
        if let Some(url) = files::file_url(&file) {
            picture[0] = json!(url);
        }
        last = Some(file);
    }
    if let (Some(dir), Some(file)) = (place.parent(), last) {
        files::let_go(dir, &file, files::KEPT_ON_DISK_BYTES);
    }
}

/// The ending and the bytes of a picture in a `data:` address, as `notebook.ts` writes them.
fn picture_bytes(address: &str) -> Option<(&'static str, Vec<u8>)> {
    let (kind, data) = address.strip_prefix("data:image/")?.split_once(',')?;
    let ending = ["svg", "png", "jpeg", "webp", "gif", "bmp"].into_iter().find(|ending| kind.starts_with(ending))?;
    let bytes = if kind.ends_with(";base64") {
        base64::engine::general_purpose::STANDARD.decode(data).ok()?
    } else {
        percent(data)
    };
    Some((ending, bytes))
}

/// An address's text as its bytes: `%3C` is `<`.
fn percent(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut read = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let code = (bytes[at] == b'%').then(|| text.get(at + 1..at + 3).and_then(|code| u8::from_str_radix(code, 16).ok())).flatten();
        read.push(code.unwrap_or(bytes[at]));
        at += if code.is_some() { 3 } else { 1 };
    }
    read
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block<T>(work: impl std::future::Future<Output = T>) -> T {
        tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(work)
    }

    #[test]
    fn a_table_is_read_and_put_in_order() {
        let reader = Reader::default();
        let read = |path: &str, text: &str, cut| -> Value {
            serde_json::from_str(&block(reader.table(path, text.into(), cut)).unwrap()).unwrap()
        };
        let table = read("a.csv", "name;n\nb;10\na;9\n\"c;\nd\";1,5\n", false);
        assert_eq!((&table["head"], &table["total"]), (&json!(["name", "n"]), &json!(3)));
        assert_eq!(table["pieces"][0], r#"[["b","10"],["a","9"],["c;\nd","1,5"]]"#);
        assert_eq!(table["columns"][1][1], true);
        assert_eq!(block(reader.order(1, false)).unwrap(), "[2,1,0]");
        assert_eq!(block(reader.order(0, true)).unwrap(), "[2,0,1]");
        // The row that is cut is left out; a TSV's fields are apart by tabs whatever its first row looks like.
        let table = read("A.TSV", "a,b,c\n1,2,3\t4\n5", true);
        assert_eq!((&table["head"], &table["total"]), (&json!(["a,b,c"]), &json!(1)));
    }

    #[test]
    fn json_is_read_as_lines_that_fold() {
        let read = |path: &str, text: &str| -> Value { serde_json::from_str(&block(Reader::default().json(path, text.into())).unwrap()).unwrap() };
        let json = read("a.json", r#"{ "big": 12345678901234567890, "of": [1, {}], "none": [] }"#);
        assert_eq!(json["count"], 8);
        assert_eq!(json["holders"], json!([[0, 7, 3, false], [2, 5, 2, false]]));
        assert_eq!(json["pieces"][0], concat!(
            r#"[[0,null,"{",false],[1,"\"big\"","12345678901234567890",true],[1,"\"of\"","[",false],[2,null,"1",true],"#,
            r#"[2,null,"{}",false],[1,null,"]",true],[1,"\"none\"","[]",false],[0,null,"}",false]]"#));
        assert_eq!(read("a.json", "{ \"a\": 1").to_string(), UNREAD);
        // Each line by itself, and one that was cut as it stands.
        let lines = read("a.jsonl", "{\"a\":1}\n\n[2]\n{\"b\":");
        assert_eq!((&lines["count"], &lines["holders"]), (&json!(7), &json!([[0, 2, 1, false], [3, 5, 1, false]])));
    }

    #[test]
    fn a_notebooks_pictures_are_kept_as_files() {
        let folder = std::env::temp_dir().join(format!("omp-previews-{}", std::process::id()));
        let text = json!({ "metadata": { "kernelspec": { "language": "python" } }, "nbformat": 4, "cells": [
            { "cell_type": "markdown", "source": ["# One\n", "![p](attachment:a%20b.png)"],
              "attachments": { "a b.png": { "image/png": "aGVsbG8=" } } },
            { "cell_type": "code", "execution_count": 3, "source": "1 + 1", "outputs": [
                { "output_type": "stream", "text": ["10%\r", "20%\n"] },
                { "output_type": "display_data", "data": { "image/svg+xml": "<svg>\u{e9}</svg>", "text/plain": "x" } },
                { "output_type": "display_data", "data": { "text/html": "<table><tr><td>1</td></tr></table>" } } ] } ] });
        let read = block(Reader::default().notebook(text.to_string().into(), Some(&folder))).unwrap();
        let read: Value = serde_json::from_str(&read).unwrap();
        let cell = |at: usize| -> Value { serde_json::from_str(read["cells"][at].as_str().unwrap()).unwrap() };
        assert_eq!(cell(0)["parts"][1], json!({ "kind": "picture", "at": 0, "alt": "p" }));
        assert_eq!((&cell(1)["run"], &cell(1)["source"]), (&json!(3), &json!("```python\n1 + 1\n```")));
        assert_eq!(cell(1)["parts"][0], json!({ "kind": "text", "text": "20%\n", "more": 0 }));
        assert_eq!(cell(1)["parts"][2]["kind"], "html");
        let kept = |at: usize| url::Url::parse(read["pictures"][at][0].as_str().unwrap()).unwrap().to_file_path().unwrap();
        assert_eq!(std::fs::read(kept(0)).unwrap(), b"hello");
        assert_eq!(std::fs::read_to_string(kept(1)).unwrap(), "<svg>\u{e9}</svg>");
        std::fs::remove_dir_all(folder).unwrap();
        assert_eq!(block(Reader::default().notebook("{}".into(), None)).unwrap(), UNREAD);
    }

    #[test]
    fn an_archives_names_are_its_folders() {
        let deep = "d/".repeat(499);
        let listed = json!({ "state": "listed", "more": false, "entries": [
            { "path": "top/b10.txt", "size": 1 }, { "path": "top/b9.txt", "size": 2, "modifiedMs": 5 },
            { "path": "top/Sub/x", "size": 4 }, { "path": format!("top/{deep}y"), "size": 0 } ] });
        let read: Value = serde_json::from_str(&block(Reader::default().archive(&listed)).unwrap()).unwrap();
        let rows = read["rows"].as_array().unwrap();
        assert_eq!(rows[0], json!(["top", 7, 0, 0, true]));
        assert_eq!(rows[rows.len() - 4..], [json!(["Sub", 4, 0, 1, true]), json!(["x", 4, 0, 2, false]),
            json!(["b9.txt", 2, 5, 1, false]), json!(["b10.txt", 1, 0, 1, false])]);
        assert_eq!((&read["open"], &read["files"], &read["unpacked"]), (&json!([0]), &json!(4), &json!(7)));
    }

    /// `cargo test --release -- --ignored --nocapture previews`: what a table of 350,000 rows takes.
    #[test]
    #[ignore = "a measurement"]
    fn a_long_table_in_time_and_memory() {
        let mut text = String::from("day,region,item,amount,price,note\n");
        for row in 0..350_000 {
            text += &format!("2026-{:02}-{:02},North {},item {row},{},{}.{:02},\"said, so\"\n", row % 12 + 1, row % 28 + 1, row % 40, row % 977, row % 500, row % 100);
        }
        let memory = |what: &str| {
            let status = std::fs::read_to_string("/proc/self/status").unwrap();
            let line = |name: &str| status.lines().find(|line| line.starts_with(name)).unwrap_or_default().to_owned();
            println!("{what}: {} {}", line("VmRSS"), line("VmHWM"));
        };
        println!("{} bytes", text.len());
        memory("before");
        let reader = Reader::default();
        let text: Arc<str> = text.into();
        let at = std::time::Instant::now();
        let table = block(reader.table("a.csv", Arc::clone(&text), false)).unwrap();
        println!("read in {:?}, {} bytes for the window", at.elapsed(), table.len());
        memory("read");
        let at = std::time::Instant::now();
        block(reader.order(2, false)).unwrap();
        println!("in order in {:?}", at.elapsed());
        let at = std::time::Instant::now();
        let first: Arc<str> = text[..2 * 1024 * 1024].into();
        block(reader.table("a.csv", first, true)).unwrap();
        println!("its first 2 MB in {:?}", at.elapsed());
    }

    /// `cargo test --release -- --ignored --nocapture long_json`: what 2 and 5 MB of JSON take.
    #[test]
    #[ignore = "a measurement"]
    fn a_long_json_in_time() {
        for megabytes in [0.2, 2.0, 5.0] {
            let mut text = String::from("[");
            let mut row = 0;
            while (text.len() as f64) < megabytes * 1e6 - 200.0 {
                text += &format!(r#"{}{{"id":{row},"name":"chat {row}","tags":["a","b"],"at":{{"x":1.5,"y":null}},"words":"said \"so\" and more"}}"#, if row == 0 { "" } else { "," });
                row += 1;
            }
            text.push(']');
            let at = std::time::Instant::now();
            let read = block(Reader::default().json("a.json", text.as_str().into())).unwrap();
            println!("{} bytes read in {:?}, {} bytes for the window", text.len(), at.elapsed(), read.len());
        }
    }
}
