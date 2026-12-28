use std::path::PathBuf;

use omp_core::download::{fetch, link, part_path, Link, STOPPED};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// One HTTP answer, to the first request that comes: `status` and `body`.
async fn serve_once(status: &'static str, body: Vec<u8>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut asked = Vec::new();
        let mut buffer = [0u8; 1024];
        while !asked.windows(4).any(|w| w == b"\r\n\r\n") {
            let n = socket.read(&mut buffer).await.unwrap();
            if n == 0 {
                return;
            }
            asked.extend_from_slice(&buffer[..n]);
        }
        let head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
        let _ = socket.write_all(head.as_bytes()).await;
        for piece in body.chunks(64 * 1024) {
            if socket.write_all(piece).await.is_err() {
                return;
            }
        }
    });
    format!("http://{address}/download/{}", "a".repeat(32))
}

fn scratch(name: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!("omp-core-download-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).unwrap();
    folder
}

#[tokio::test]
async fn a_download_is_written_whole_under_its_name_with_its_progress() {
    let body: Vec<u8> = (0..3 * 1024 * 1024 + 17).map(|i| (i % 251) as u8).collect();
    let url = serve_once("200 OK", body.clone()).await;
    let dest = scratch("whole").join("big.bin");
    let mut seen = Vec::new();
    fetch(&url, &dest, |got| seen.push(got), || false).await.unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), body);
    assert_eq!(seen.last(), Some(&(body.len() as u64)));
    assert!(!part_path(&dest).exists());
}

#[tokio::test]
async fn a_stopped_download_leaves_nothing_behind() {
    let url = serve_once("200 OK", vec![7u8; 4 * 1024 * 1024]).await;
    let dest = scratch("stopped").join("big.bin");
    assert_eq!(fetch(&url, &dest, |_| {}, || true).await, Err(STOPPED.to_owned()));
    assert!(!dest.exists());
    assert!(!part_path(&dest).exists());
}

#[tokio::test]
async fn a_refused_link_says_what_the_server_said() {
    let url = serve_once("404 Not Found", b"This download link is unknown or has expired".to_vec()).await;
    let dest = scratch("refused").join("big.bin");
    assert_eq!(fetch(&url, &dest, |_| {}, || false).await, Err("This download link is unknown or has expired".to_owned()));
    assert!(!dest.exists());
}

#[tokio::test]
async fn the_link_is_on_the_servers_address_and_an_older_server_has_none() {
    let ticket = format!("/download/{}", "b".repeat(32));
    let given = ticket.clone();
    let answer = link("https://box.example:8443/", "/work", "docs/a.pdf", move |method, args: Value| {
        assert_eq!(method, "downloadLink");
        assert_eq!(args, json!({ "folder": "/work", "path": "docs/a.pdf" }));
        let given = given.clone();
        async move { Ok(json!({ "path": given, "size": 12, "name": "a.pdf" })) }
    })
    .await;
    assert_eq!(answer, Ok(Some(Link { url: format!("https://box.example:8443{ticket}"), size: 12 })));

    let older = link("https://box.example", "/work", "a.pdf", |_, _| async {
        Err("Unknown method A1.workspaceFiles.downloadLink".to_owned())
    })
    .await;
    assert_eq!(older, Ok(None));
    let refused = link("https://box.example", "/work", "a.pdf", |_, _| async { Err("docs is not a file.".to_owned()) }).await;
    assert_eq!(refused, Err("docs is not a file.".to_owned()));
}
