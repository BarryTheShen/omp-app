//! The server's address from what was typed, as the iPhone app reads it (`apps/native/src/pairing.ts`, `serverOrigin`):
//! `https://` added when no scheme was given, any path dropped, a default port left out. None when it is no web address.

use url::Url;

pub fn server_origin(typed: &str) -> Option<String> {
    let trimmed = typed.trim();
    if trimmed.is_empty() {
        return None;
    }
    let has_scheme = trimmed
        .split_once("://")
        .is_some_and(|(scheme, _)| !scheme.is_empty() && scheme.bytes().all(|b| b.is_ascii_alphabetic()));
    let url = Url::parse(&if has_scheme { trimmed.to_owned() } else { format!("https://{trimmed}") }).ok()?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return None;
    }
    url.host_str()?;
    Some(url.origin().ascii_serialization())
}

/// Whether a server answers at its address now (any HTTP answer within 5 s): the server menu's dot.
pub async fn answers(origin: &str) -> bool {
    let Ok(client) = reqwest::Client::builder().timeout(std::time::Duration::from_secs(5)).build() else {
        return false;
    };
    client.get(origin).send().await.is_ok()
}

/// The socket's address for a server: `wss://` for `https://`, at `/ws`.
///
/// It asks for the app's own frame compression (`?frames=deflate`, the server's `FRAMES_DEFLATE`): this app's WebSocket
/// negotiates no compression, and the frames are JSON that shrinks many times (a start's Workbench list, 254 KB, took
/// 24 s over a link from China, holding every other answer behind it). A server without it sends text as before. With
/// `&context=1` each frame is packed against the ones before it (`frames.rs`).
pub fn socket_url(origin: &str) -> String {
    let rest = origin.strip_prefix("https://").map(|host| format!("wss://{host}"));
    let rest = rest.or_else(|| origin.strip_prefix("http://").map(|host| format!("ws://{host}")));
    format!("{}/ws?frames=deflate&context=1", rest.unwrap_or_else(|| origin.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bare_name_is_https() {
        assert_eq!(server_origin("vm.example.ts.net").as_deref(), Some("https://vm.example.ts.net"));
        assert_eq!(server_origin("  vm.example.ts.net:8443 ").as_deref(), Some("https://vm.example.ts.net:8443"));
    }

    #[test]
    fn a_path_and_a_default_port_are_dropped() {
        assert_eq!(server_origin("https://host:443/app/chats?x=1").as_deref(), Some("https://host"));
        assert_eq!(server_origin("http://host:80/").as_deref(), Some("http://host"));
        assert_eq!(server_origin("HTTP://Host:4451/x").as_deref(), Some("http://host:4451"));
    }

    #[test]
    fn no_web_address_is_none() {
        assert_eq!(server_origin(""), None);
        assert_eq!(server_origin("   "), None);
        assert_eq!(server_origin("ftp://host"), None);
        assert_eq!(server_origin("https://"), None);
    }

    #[test]
    fn the_socket_goes_to_ws() {
        assert_eq!(socket_url("https://host:4451"), "wss://host:4451/ws?frames=deflate&context=1");
        assert_eq!(socket_url("http://127.0.0.1:7777"), "ws://127.0.0.1:7777/ws?frames=deflate&context=1");
    }
}
