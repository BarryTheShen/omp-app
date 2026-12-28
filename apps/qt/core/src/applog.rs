//! The app's own log (written by Qt's message handler, `cpp/applog.cpp`): `app.log` in the state folder, one line per
//! message (`<time> <level>[ [category]] <message>`), the file before it kept as `app.log.1`. What the person sends to
//! the server ("Send the app's log") is its end; the QML errors among new lines go to the server by themselves.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// The log's name in the state folder (`kept::state_file`).
pub const FILE: &str = "app.log";
/// The most of the log one report sends (the server takes 256 KiB of text; its head says whose it is).
pub const SEND_CHARS: usize = 255 * 1024;

fn before(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".1");
    PathBuf::from(name)
}

/// The log's end, the file before it first: at most `max` characters, starting at a line's start.
pub fn tail(path: &Path, max: usize) -> String {
    let mut text = std::fs::read_to_string(before(path)).unwrap_or_default();
    text.push_str(&std::fs::read_to_string(path).unwrap_or_default());
    let chars = text.chars().count();
    if chars <= max {
        return text;
    }
    let cut: String = text.chars().skip(chars - max).collect();
    match cut.find('\n') {
        Some(at) => cut[at + 1..].to_owned(),
        None => cut,
    }
}

/// What the log has gained since `offset` (whole lines only), and where to read from next. A log that started again
/// (shorter than `offset`) is read from its start.
pub fn read_from(path: &Path, offset: u64) -> (String, u64) {
    let Ok(mut file) = std::fs::File::open(path) else { return (String::new(), 0) };
    let length = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let from = if length < offset { 0 } else { offset };
    if file.seek(SeekFrom::Start(from)).is_err() {
        return (String::new(), from);
    }
    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return (String::new(), from);
    }
    // A line still being written waits for the next read.
    let whole = bytes.iter().rposition(|&byte| byte == b'\n').map_or(0, |at| at + 1);
    (String::from_utf8_lossy(&bytes[..whole]).into_owned(), from + whole as u64)
}

/// The errors among `lines` worth telling the server: QML's (they name a `qrc:` place) and JavaScript's, said as a
/// warning or worse. Each without its time, so the same error twice reads the same.
pub fn errors(lines: &str) -> Vec<String> {
    lines
        .lines()
        .filter_map(|line| line.split_once(' ').map(|(_, rest)| rest))
        .filter(|rest| ["warning", "critical", "fatal"].iter().any(|level| rest.starts_with(level)))
        .filter(|rest| rest.contains("qrc:") || rest.contains("Error:"))
        .map(str::to_owned)
        .collect()
}

/// The lines among `lines` the server keeps from the app as it is used (the probes' delivery, thread "Desktop app:
/// probes and logs"): every probe (`[omp.probe]`, and QML's `probe …` lines), and whatever was said as a warning or
/// worse. Whole lines, their time kept.
pub fn probes(lines: &str) -> Vec<&str> {
    lines
        .lines()
        .filter(|line| {
            let rest = line.split_once(' ').map_or("", |(_, rest)| rest);
            rest.contains("[omp.probe]")
                || rest.contains(" probe ")
                || ["warning", "critical", "fatal"].iter().any(|level| rest.starts_with(level))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omp-applog-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join(FILE)
    }

    #[test]
    fn the_tail_takes_the_file_before_first_and_starts_at_a_line() {
        let path = scratch("tail");
        std::fs::write(before(&path), "old one\nold two\n").unwrap();
        std::fs::write(&path, "new one\nnew two\n").unwrap();
        assert_eq!(tail(&path, 1000), "old one\nold two\nnew one\nnew two\n");
        assert_eq!(tail(&path, 12), "new two\n");
    }

    #[test]
    fn new_lines_are_read_whole_from_where_the_last_read_ended_and_again_from_the_start_after_a_rotation() {
        let path = scratch("from");
        std::fs::write(&path, "a\nb\npart").unwrap();
        let (text, next) = read_from(&path, 0);
        assert_eq!((text.as_str(), next), ("a\nb\n", 4));
        std::fs::write(&path, "a\nb\npartial line\nc\n").unwrap();
        assert_eq!(read_from(&path, next).0, "partial line\nc\n");
        std::fs::write(&path, "fresh\n").unwrap();
        assert_eq!(read_from(&path, 40).0, "fresh\n");
    }

    #[test]
    fn only_qml_and_javascript_errors_are_told_without_their_time() {
        let lines = "2026-12-05T01:00:00.000 warning [qml] qrc:/qt/qml/app/omp/desktop/qml/Icon.qml:15:21: Invalid property assignment\n\
                     2026-12-05T01:00:01.000 debug qrc:/x.qml:1: just talk\n\
                     2026-12-05T01:00:02.000 warning qt.qpa.wayland: no window manager decorations\n\
                     2026-12-05T01:00:03.000 critical [js] TypeError: Cannot read property 'x' of null\n";
        assert_eq!(
            errors(lines),
            vec![
                "warning [qml] qrc:/qt/qml/app/omp/desktop/qml/Icon.qml:15:21: Invalid property assignment".to_owned(),
                "critical [js] TypeError: Cannot read property 'x' of null".to_owned(),
            ]
        );
    }

    #[test]
    fn probes_and_warnings_are_kept_with_their_time_and_talk_is_left_out() {
        let lines = "2026-12-10T16:00:00.000 info [omp.probe] click {\"name\":\"Inbox\"}\n\
                     2026-12-10T16:00:01.000 debug just talk\n\
                     2026-12-10T16:00:02.000 warning [qml] probe icon-missing {\"shape\":\"bell\"}\n\
                     2026-12-10T16:00:03.000 info qt.qpa.xcb: started\n\
                     2026-12-10T16:00:04.000 critical [js] TypeError: x is null\n";
        assert_eq!(
            probes(lines),
            vec![
                "2026-12-10T16:00:00.000 info [omp.probe] click {\"name\":\"Inbox\"}",
                "2026-12-10T16:00:02.000 warning [qml] probe icon-missing {\"shape\":\"bell\"}",
                "2026-12-10T16:00:04.000 critical [js] TypeError: x is null",
            ]
        );
    }
}
