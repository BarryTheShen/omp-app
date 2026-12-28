//! One app at a time, as the Tauri window's single instance: the first launch listens on a socket in the session's
//! runtime folder; a second launch hands it one line (its link, or `focus`) and ends, and the running app brings its
//! window forward and opens what the link names. A socket left by an app that ended is taken over.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// What a second launch hands over when it brings no link.
pub const FOCUS: &str = "focus";
/// What `omp-desktop --new-window` hands over: a window of its own, beside those open.
pub const NEW_WINDOW: &str = "--new-window";

/// The socket: `$XDG_RUNTIME_DIR/omp-desktop.sock` (the user's own, cleared at log-out), else under the home's cache.
pub fn socket_path() -> Option<PathBuf> {
    if let Some(runtime) = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).filter(|dir| dir.is_absolute()) {
        return Some(runtime.join("omp-desktop.sock"));
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|dir| dir.is_absolute())?;
    Some(home.join(".cache").join("omp-desktop.sock"))
}

/// Who this launch is: the first (it keeps the listener), or another one, which handed `line` over.
pub enum Launch {
    First(UnixListener),
    Handed,
}

/// Hands `line` to the app already running at `path`, else takes the socket (removing one an ended app left).
pub fn claim(path: &Path, line: &str) -> std::io::Result<Launch> {
    if let Ok(mut stream) = UnixStream::connect(path) {
        stream.set_write_timeout(Some(Duration::from_secs(2)))?;
        stream.write_all(format!("{}\n", line.replace('\n', " ")).as_bytes())?;
        return Ok(Launch::Handed);
    }
    let _ = std::fs::remove_file(path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    Ok(Launch::First(UnixListener::bind(path)?))
}

/// Reads each later launch's line and gives it to `take`, for as long as the app runs (on a thread of its own).
pub fn listen(listener: UnixListener, take: impl Fn(String) + Send + 'static) {
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let mut line = String::new();
            if BufReader::new(stream).read_line(&mut line).is_ok() && !line.trim().is_empty() {
                take(line.trim().to_owned());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn a_second_launch_hands_its_line_to_the_first() {
        let dir = std::env::temp_dir().join(format!("omp-instance-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("app.sock");
        // A socket left by an app that ended is taken over.
        drop(UnixListener::bind(&path).unwrap());
        let Launch::First(listener) = claim(&path, FOCUS).unwrap() else { panic!("the first launch keeps the socket") };
        let (sent, got) = mpsc::channel();
        listen(listener, move |line| sent.send(line).unwrap());
        assert!(matches!(claim(&path, "omp-app://open?server=http://127.0.0.1:4317").unwrap(), Launch::Handed));
        assert_eq!(got.recv_timeout(Duration::from_secs(2)).unwrap(), "omp-app://open?server=http://127.0.0.1:4317");
        assert!(matches!(claim(&path, FOCUS).unwrap(), Launch::Handed));
        assert_eq!(got.recv_timeout(Duration::from_secs(2)).unwrap(), FOCUS);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
