//! What is recorded by voice, on this computer until the server has it (`qml/Recording.qml`): each part's WAV file in a
//! folder of its own, and one file for each server of what is not sent yet, so that a start goes on with it.

use crate::kept;
use serde_json::Value;
use std::path::{Path, PathBuf};

/// `voice` in the app's state folder.
pub fn dir() -> Option<PathBuf> {
    kept::state_file("voice")
}

/// Where a new part is recorded in `dir`: a name no other app's has, `nonce` of this one's.
pub fn part(dir: &Path, nonce: u128) -> PathBuf {
    dir.join(format!("omp-voice-{}-{nonce}.wav", std::process::id()))
}

/// Whether `path` is a part's file in `dir`: what QML names is read, written and removed nowhere else.
pub fn is_part(dir: &Path, path: &Path) -> bool {
    path.parent() == Some(dir)
        && path.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("omp-voice-") && name.ends_with(".wav"))
}

/// The file of what waits for `server`.
pub fn unsent_file(dir: &Path, server: &str) -> PathBuf {
    let name: String = server.chars().map(|char| if char.is_ascii_alphanumeric() || char == '.' { char } else { '_' }).collect();
    dir.join(format!("{name}.json"))
}

/// Removes the parts no server's file names: what was played, and what a killed app had sent.
pub fn tidy(dir: &Path) {
    let files: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|file| file.path()).collect();
    let unsent: Vec<String> =
        files.iter().filter(|path| path.extension().is_some_and(|ending| ending == "json")).map(|path| kept::read(path).to_string()).collect();
    for path in files.iter().filter(|path| is_part(dir, path)) {
        let name = path.file_name().and_then(|name| name.to_str()).unwrap_or_default();
        if !unsent.iter().any(|kept| kept.contains(name)) {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Keeps what is not sent to a server yet; null for nothing.
pub fn keep(file: &Path, unsent: &Value) {
    if unsent.is_null() {
        kept::forget(file);
    } else {
        kept::write(file, unsent);
    }
}

/// A WAV whose app was killed while it recorded says no length, or the wrong one: it is what the file has.
pub fn mend_wav(bytes: &mut Vec<u8>) {
    if bytes.len() < 12 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return;
    }
    let mut at = 12;
    while at + 8 <= bytes.len() {
        let said = u32::from_le_bytes([bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]]) as usize;
        if &bytes[at..at + 4] != b"data" {
            // Each part of the file begins at an even place.
            at = at.saturating_add(8 + said + said % 2);
            continue;
        }
        let has = bytes.len() - at - 8;
        if said == has {
            return;
        }
        if said > 0 && said < has {
            // Something stands after the sound: the length is right.
            return;
        }
        // Whole samples of 16 bits.
        bytes.truncate(at + 8 + has - has % 2);
        let data = (has - has % 2) as u32;
        bytes[at + 4..at + 8].copy_from_slice(&data.to_le_bytes());
        let riff = (bytes.len() - 8) as u32;
        bytes[4..8].copy_from_slice(&riff.to_le_bytes());
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn wav(said: u32, sound: &[u8]) -> Vec<u8> {
        let mut bytes = b"RIFF\xff\xff\xff\xffWAVEfmt \x10\0\0\0\x01\0\x01\0\x80\x3e\0\0\0\x7d\0\0\x02\0\x10\0LIST\x03\0\0\0abc\0data".to_vec();
        bytes.extend(said.to_le_bytes());
        bytes.extend(sound);
        bytes
    }

    #[test]
    fn a_recording_cut_off_says_the_length_it_has() {
        for said in [0, u32::MAX] {
            let mut cut = wav(said, &[1, 2, 3, 4, 5]);
            mend_wav(&mut cut);
            assert_eq!(cut[cut.len() - 8..], [4, 0, 0, 0, 1, 2, 3, 4]);
            assert_eq!(u32::from_le_bytes(cut[4..8].try_into().unwrap()) as usize, cut.len() - 8);
        }
        let whole = wav(4, &[1, 2, 3, 4]);
        let mut same = whole.clone();
        mend_wav(&mut same);
        assert_eq!(same, whole);
        let mut other = b"not a recording".to_vec();
        mend_wav(&mut other);
        assert_eq!(other, b"not a recording");
    }

    #[test]
    fn a_start_keeps_the_parts_not_sent_and_removes_the_others() {
        let dir = std::env::temp_dir().join(format!("omp-voice-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let [waits, played] = [part(&dir, 1), part(&dir, 2)];
        for path in [&waits, &played] {
            std::fs::write(path, "sound").unwrap();
        }
        let file = unsent_file(&dir, "https://here.test:8443");
        keep(&file, &json!({ "jobs": [{ "url": format!("file://{}", waits.display()) }] }));
        kept::settle();
        tidy(&dir);
        assert!(waits.exists() && !played.exists());
        assert!(is_part(&dir, &waits) && !is_part(&dir, &file) && !is_part(&dir, &dir.join("../omp-voice-1.wav")));
        keep(&file, &Value::Null);
        kept::settle();
        assert!(!file.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
