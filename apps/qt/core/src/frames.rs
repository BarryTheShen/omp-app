//! The server's compressed frames, unpacked: this app's WebSocket has no compression of its own, so it asks the server to
//! deflate them (`?frames=deflate&context=1`, the contracts' `FRAMES_CONTEXT_PARAM`). Each comes packed against the ones
//! before it on its link, as a browser's WebSocket does it: a busy chat's news take a seventh of what they take each on
//! its own.

use miniz_oxide::inflate::core::inflate_flags::TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF;
use miniz_oxide::inflate::core::{decompress, DecompressorOxide};
use miniz_oxide::inflate::TINFLStatus;
use tokio_tungstenite::tungstenite::Message;

/// How much of what came before a frame is packed against (`FRAME_CONTEXT_BYTES`).
const CONTEXT: usize = 32 * 1024;
/// The first byte of a message packed against the ones before it (`FRAME_CONTEXT_MARK`); no raw-deflated one begins so.
const MARK: u8 = 0x07;

/// One link's frames, from its first message on.
#[derive(Default)]
pub struct Frames {
    /// The last [`CONTEXT`] bytes that came, unpacked.
    before: Vec<u8>,
}

impl Frames {
    /// A frame's JSON: a text message as it is; a binary one unpacked, against what came before it, or on its own from a
    /// server that does not know of that.
    pub fn text(&mut self, message: Message) -> Result<String, String> {
        match message {
            Message::Text(text) => Ok(text.as_str().to_owned()),
            Message::Binary(bytes) => match bytes.split_first() {
                Some((&MARK, packed)) => {
                    let start = self.before.len();
                    inflate(packed, &mut self.before)?;
                    let text = utf8(&self.before[start..]);
                    let old = self.before.len().saturating_sub(CONTEXT);
                    self.before.drain(..old);
                    text
                }
                _ => {
                    let mut alone = Vec::new();
                    inflate(&bytes, &mut alone)?;
                    utf8(&alone)
                }
            },
            _ => Err("not a frame".into()),
        }
    }
}

fn utf8(bytes: &[u8]) -> Result<String, String> {
    std::str::from_utf8(bytes).map(str::to_owned).map_err(|error| format!("a compressed frame that is no text: {error}"))
}

/// Adds what `packed` (raw deflate, RFC 1951) holds to `out`, whose end it may refer back to.
fn inflate(packed: &[u8], out: &mut Vec<u8>) -> Result<(), String> {
    let mut state = Box::new(DecompressorOxide::new());
    let mut read = 0;
    let mut end = out.len();
    out.resize(end + (packed.len() * 4).max(1024), 0);
    loop {
        let (status, took, gave) =
            decompress(&mut state, &packed[read..], out, end, TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF);
        read += took;
        end += gave;
        match status {
            TINFLStatus::Done => break,
            TINFLStatus::HasMoreOutput => out.resize(out.len() * 2, 0),
            status => return Err(format!("a compressed frame that does not inflate: {status:?}")),
        }
    }
    out.truncate(end);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    /// Messages as the server packs them, one after the other on one link.
    fn packed(text: &str) -> Message {
        Message::binary(base64::engine::general_purpose::STANDARD.decode(text).unwrap())
    }

    #[test]
    fn frames_packed_against_the_ones_before_them_are_read_in_their_order() {
        let pong = |seq: u32| format!(r#"{{"type":"event","seq":{seq},"payload":{{"text":"pong — ünïcode"}}}}"#);
        // More than is looked back to, so what came first is out of reach for the last.
        let long = "ab".repeat(20_000);
        let mut frames = Frames::default();
        for (message, json) in [
            (
                "B6tWKqksSFWyUkotS80rUdJRKk4tVLIy1FEqSKzMyU9MUbKqVipJrShRslIqyM9LV3jUMEXh8J68w+uT81NSlWprAQ==",
                pong(1),
            ),
            ("B8Ou34ho/QA=", pong(2)),
            (
                "B+3JMREAAAgEoC7fTHvY3UlTcIz8VgMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACez",
                format!(r#"{{"text":"{long}"}}"#),
            ),
            (
                "B+3BQQkAIBQFsCy+GLZRsME/CGJ3T7bYdlJrV3rGVFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV/5b7AA==",
                format!(r#"{{"text":"{long}!"}}"#),
            ),
            (
                "B6tWKqksSFWyUkotS80rUdJRKk4tVLIy1lEqSKzMyU9MUbKqVipJrShRslIqyM9LV6qtBQA=",
                r#"{"type":"event","seq":3,"payload":{"text":"pong"}}"#.to_owned(),
            ),
        ] {
            assert_eq!(frames.text(packed(message)), Ok(json));
        }
        // On another link nothing came before.
        assert!(Frames::default().text(packed("B8Ou34ho/QA=")).is_err());
    }

    #[test]
    fn a_frame_packed_on_its_own_and_plain_text_are_read_too() {
        use std::io::Write;
        let json = r#"{"type":"event","stream":"A0.threads/changed","payload":{"id":"t1"}}"#.repeat(200);
        let mut deflater = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        deflater.write_all(json.as_bytes()).unwrap();
        let bytes = deflater.finish().unwrap();
        let mut frames = Frames::default();
        assert_eq!(frames.text(Message::binary(bytes)), Ok(json.clone()));
        assert_eq!(frames.text(Message::text(json.clone())), Ok(json));
        assert!(frames.text(Message::binary(vec![0xff, 0x00, 0x13])).is_err());
        assert!(frames.text(Message::binary(vec![])).is_err());
    }
}
