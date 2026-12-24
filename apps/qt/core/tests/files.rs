//! A linked file read for the viewer (`files.rs`): which viewer, how it is read, what is kept.

use std::cell::RefCell;

use omp_core::files::{colouring, choose, decode_text, keep, language_of, read_length, read_start, Chunk, Choice, Viewer};

const MIB: u64 = 1024 * 1024;

#[test]
fn the_viewer_is_the_web_ones() {
    let editable = |viewer| Choice { viewer, editable: true, partial: false, sniff: false };
    let shown = |viewer| Choice { viewer, editable: false, partial: false, sniff: false };
    let partial = |viewer| Choice { viewer, editable: false, partial: true, sniff: false };
    assert_eq!(choose("text/markdown; charset=utf-8", 10), editable(Viewer::Markdown));
    assert_eq!(choose("text/x-rust", 10), editable(Viewer::Text));
    assert_eq!(choose("application/json", 10), editable(Viewer::Text));
    assert_eq!(choose("text/html", 10), editable(Viewer::Html));
    assert_eq!(choose("text/html", 4 * MIB), editable(Viewer::Html));
    assert_eq!(choose("image/png", 10), shown(Viewer::Image));
    // Past 2 MiB text is read-only, its first 2 MiB read until Load all.
    assert_eq!(choose("text/plain", 3 * MIB), partial(Viewer::Text));
    assert_eq!(choose("text/markdown", 3 * MIB), partial(Viewer::Markdown));
    // Too big to show, or a kind this viewer does not show: the system's app.
    assert_eq!(choose("text/plain", 21 * MIB), shown(Viewer::Other));
    assert_eq!(choose("text/html", 6 * MIB), shown(Viewer::Other));
    assert_eq!(choose("image/png", 51 * MIB), shown(Viewer::Other));
    assert_eq!(choose("application/pdf", 10), shown(Viewer::Pdf));
    assert_eq!(choose("application/pdf", 101 * MIB), shown(Viewer::Other));
    assert_eq!(choose("video/mp4", 10), shown(Viewer::Other));
    // Unknown: tried as text up to 2 MiB.
    assert_eq!(choose("application/octet-stream", 10), Choice { viewer: Viewer::Text, editable: true, partial: false, sniff: true });
    assert_eq!(choose("application/octet-stream", 3 * MIB), shown(Viewer::Other));
    assert_eq!(read_length(partial(Viewer::Text), 7 * MIB, false), 2 * MIB);
    assert_eq!(read_length(partial(Viewer::Text), 7 * MIB, true), 7 * MIB);
    assert_eq!(read_length(editable(Viewer::Text), 4 * MIB, false), 4 * MIB);
    assert_eq!(read_length(shown(Viewer::Image), 7 * MIB, false), 7 * MIB);
}

#[test]
fn text_cut_at_the_read_limit_loses_only_its_cut_character() {
    let bytes = "aé".as_bytes();
    assert_eq!(decode_text(&bytes[..2], false).as_deref(), Some("a"));
    assert_eq!(decode_text(&bytes[..2], true), None);
    assert_eq!(decode_text(&[0xff, b'a'], false), None);
}

fn chunk(bytes: &[u8], size: u64, modified_ms: f64) -> Chunk {
    Chunk { bytes: bytes.to_vec(), size, modified_ms }
}

#[tokio::test]
async fn chunks_join_and_a_change_mid_read_starts_over() {
    let file = vec![7u8; 1_200_000];
    let calls = RefCell::new(Vec::new());
    // The file's time changes after the first chunk of the first attempt.
    let (bytes, size) = read_start(file.len() as u64, |offset, length| {
        calls.borrow_mut().push((offset, length));
        let time = if calls.borrow().len() == 1 { 1.0 } else { 2.0 };
        let piece = file[offset as usize..(offset + length) as usize].to_vec();
        async move { Ok(chunk(&piece, 1_200_000, time)) }
    })
    .await
    .unwrap();
    assert_eq!((bytes.len(), size), (1_200_000, 1_200_000));
    assert_eq!(
        *calls.borrow(),
        vec![(0, 524_288), (524_288, 524_288), (0, 524_288), (524_288, 524_288), (1_048_576, 151_424)]
    );
}

#[tokio::test]
async fn a_file_that_never_holds_still_fails_and_a_shortened_one_ends() {
    let mut time = 0.0;
    let failed = read_start(2 * MIB, |_, length| {
        time += 1.0;
        let piece = vec![0u8; length as usize];
        let at = time;
        async move { Ok(chunk(&piece, 2 * MIB, at)) }
    })
    .await;
    assert_eq!(failed, Err("it kept changing while it was read".to_owned()));
    let (bytes, _) = read_start(10, |offset, _| async move {
        Ok(chunk(if offset == 0 { b"abcd" } else { b"" }, 10, 1.0))
    })
    .await
    .unwrap();
    assert_eq!(bytes, b"abcd");
}

#[test]
fn kept_under_its_own_name_and_its_language_from_its_name() {
    let dir = std::env::temp_dir().join(format!("omp-files-test-{}", std::process::id()));
    let kept = keep(&dir, "/work", "docs/report.pdf", b"%PDF").unwrap();
    assert_eq!(kept.file_name().unwrap(), "report.pdf");
    assert_eq!(std::fs::read(&kept).unwrap(), b"%PDF");
    assert_ne!(keep(&dir, "/other", "docs/report.pdf", b"x").unwrap(), kept);
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(language_of("src/app.ts"), "ts");
    assert_eq!(language_of("Dockerfile"), "Dockerfile");
    assert_eq!(language_of(".bashrc"), ".bashrc");
}

/// The files port of a folder holding these files (path, media type, bytes).
fn port(files: &'static [(&'static str, &'static str, &'static [u8])]) -> impl Fn(&'static str, serde_json::Value) -> std::future::Ready<Result<serde_json::Value, String>> {
    use base64::Engine;
    move |method, args| {
        let path = args["path"].as_str().unwrap().to_owned();
        let Some((_, media, bytes)) = files.iter().find(|(name, _, _)| *name == path) else {
            return std::future::ready(Err("not found".to_owned()));
        };
        std::future::ready(Ok(match method {
            "stat" => serde_json::json!({ "kind": "file", "size": bytes.len(), "modifiedMs": 1.0, "hash": null, "mediaType": media }),
            _ => {
                let offset = args["offset"].as_u64().unwrap() as usize;
                let end = (offset + args["length"].as_u64().unwrap() as usize).min(bytes.len());
                serde_json::json!({ "bytes": base64::engine::general_purpose::STANDARD.encode(&bytes[offset..end]), "size": bytes.len(), "modifiedMs": 1.0 })
            }
        }))
    }
}

#[tokio::test]
async fn a_linked_file_is_shown_as_its_kind() {
    use omp_core::files::open;
    async fn view<C, F>(folder: &str, path: &str, cache: Option<&std::path::Path>, all: bool, call: C) -> Result<serde_json::Value, String>
    where
        C: Fn(&'static str, serde_json::Value) -> F,
        F: std::future::Future<Output = Result<serde_json::Value, String>>,
    {
        let opened = open(folder, path, 512 * 1024, false, &call).await?;
        omp_core::files::view(folder, path, cache, all, &opened, call).await
    }
    let call = port(&[
        ("docs/guide.md", "text/markdown", b"# Guide\n[next](next.md)"),
        ("src/app.ts", "text/typescript", b"const a = 1;"),
        ("blob.bin", "application/octet-stream", &[0xff, 0x00]),
        ("paper.pdf", "application/pdf", b"%PDF"),
        ("site/index.html", "text/html", b"<p>hi</p>"),
        ("logo.png", "image/png", b"\x89PNG"),
    ]);
    let guide = view("/work", "docs/guide.md", None, false, &call).await.unwrap();
    assert_eq!(guide["viewer"], "markdown");
    assert_eq!(guide["from"], "docs");
    assert_eq!(guide["text"], "# Guide\n[next](next.md)");
    let code = view("/work", "src/app.ts", None, false, &call).await.unwrap();
    assert_eq!(code["viewer"], "text");
    assert!(code.get("runs").is_none());
    assert_eq!(view("/work", "blob.bin", None, false, &call).await.unwrap()["viewer"], "other");
    assert_eq!(view("/work", "paper.pdf", None, false, &call).await, Err("this computer has no folder to keep it in".to_owned()));
    let dir = std::env::temp_dir().join(format!("omp-view-test-{}", std::process::id()));
    let logo = view("/work", "logo.png", Some(&dir), false, &call).await.unwrap();
    assert!(logo["image"].as_str().unwrap().starts_with("file:///") && logo["image"].as_str().unwrap().ends_with("/logo.png"));
    let paper = view("/work", "paper.pdf", Some(&dir), false, &call).await.unwrap();
    assert_eq!(paper["viewer"], "pdf");
    assert!(paper["pdf"].as_str().unwrap().ends_with("/paper.pdf"));
    let page = view("/work", "site/index.html", None, false, &call).await.unwrap();
    assert_eq!((page["viewer"].as_str(), page["text"].as_str(), page["editable"].as_bool()), (Some("html"), Some("<p>hi</p>"), Some(true)));
    let saved = omp_core::files::save("/work", "paper.pdf", &dir, false, &call).await.unwrap();
    assert!(saved.ends_with("/paper.pdf"));
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(view("/work", "gone.md", None, false, &call).await, Err("not found".to_owned()));
}

#[test]
fn a_source_has_its_colours_by_where_each_starts() {
    // `é` is one of the window's units, the bin two.
    let text = "const é = 1; // 🗑\nlet b = 2;\n";
    let colours = colouring(text, "src/app.ts").unwrap();
    let units: Vec<u16> = text.encode_utf16().collect();
    let at: Vec<usize> = colours["at"].as_array().unwrap().iter().map(|start| start.as_u64().unwrap() as usize).collect();
    let runs: Vec<(String, String)> = at
        .iter()
        .enumerate()
        .map(|(run, start)| {
            let end = at.get(run + 1).copied().unwrap_or(units.len());
            let name = &colours["names"][colours["of"][run].as_u64().unwrap() as usize];
            (name.as_str().unwrap().to_owned(), String::from_utf16(&units[*start..end]).unwrap())
        })
        .collect();
    assert_eq!(runs[0], ("keyword".to_owned(), "const".to_owned()));
    assert!(runs.iter().any(|(name, words)| name == "comment" && words.starts_with("// 🗑")), "{runs:?}");
    assert!(runs.iter().any(|(name, words)| name == "keyword" && words == "let"), "{runs:?}");
    assert_eq!(runs.iter().map(|(_, words)| words.as_str()).collect::<String>(), text);
    assert_eq!(colouring("words", "notes.nothing"), None);
}

#[tokio::test]
async fn a_small_file_opens_in_one_answer_and_a_longer_one_by_its_parts() {
    use omp_core::files::{open, view, Kept};
    use std::sync::Arc;
    let calls = RefCell::new(Vec::new());
    let stat = |size: u64| serde_json::json!({ "kind": "file", "size": size, "modifiedMs": 1.0, "hash": "a", "mediaType": "text/plain" });
    let call = |method: &'static str, args: serde_json::Value| {
        calls.borrow_mut().push(method);
        std::future::ready(Ok(match (method, args["path"].as_str().unwrap()) {
            ("open", "short.txt") => serde_json::json!({ "stat": stat(5), "text": "Hello" }),
            ("open", "logo.png") => serde_json::json!({ "stat": stat(2), "bytes": "aGk=" }),
            ("open", _) => serde_json::json!({ "stat": stat(3) }),
            _ => serde_json::json!({ "bytes": "YWJj", "size": 3, "modifiedMs": 1.0 }),
        }))
    };
    let short = Arc::new(open("/work", "short.txt", 512 * 1024, true, call).await.unwrap());
    assert_eq!(view("/work", "short.txt", None, false, &short, call).await.unwrap()["text"], "Hello");
    assert_eq!(*calls.borrow(), ["open"]);
    assert_eq!(open("/work", "logo.png", 512 * 1024, true, call).await.unwrap().bytes.as_deref(), Some(b"hi".as_slice()));
    let long = Arc::new(open("/work", "long.txt", 1, true, call).await.unwrap());
    assert_eq!(view("/work", "long.txt", None, false, &long, call).await.unwrap()["text"], "abc");
    assert_eq!(*calls.borrow(), ["open", "open", "open", "read"]);

    // The next time it is here, until it is written or another version is there.
    let mut kept = Kept::default();
    kept.keep("short", &short);
    kept.keep("long", &long);
    assert_eq!(kept.get("long"), None);
    let again = kept.get("short").unwrap();
    assert!(again.is_of(&stat(5)));
    assert!(!again.is_of(&stat(6)));
    kept.forget("short");
    assert_eq!(kept.get("short"), None);
}
