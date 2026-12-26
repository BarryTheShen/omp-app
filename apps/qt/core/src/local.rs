//! This computer's own omp-app server, as the Tauri window finds and starts it (`apps/desktop/src-tauri/src/address.rs`,
//! `server.rs`): the server records itself when it listens, in `instance.json` in its state folder
//! (`$XDG_STATE_HOME/omp-app`, else `~/.local/state/omp-app`), with its pid and its address
//! `http://127.0.0.1:<port>/#token=<token>`. A record names a server when its process lives and its port answers. When
//! none runs, the `omp-app` command (the omp-app package) is started detached, in the home folder, on the desktop port
//! when it is free; the record then names it. The app pairs with it by itself: the launch token makes a one-time code on
//! the server's own computer (`/pair/new-code`), and the code pairs the app as any device (`pairing.rs`).

use std::ffi::OsStr;
use std::fs;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const PREFIX: &str = "http://127.0.0.1:";
const TOKEN_MARK: &str = "/#token=";
/// The port the `omp-app` command, the user service and the desktop window share, so the web app keeps its settings.
pub const DESKTOP_PORT: &str = "4317";
/// How long a record that names a live process gets to answer before it counts as stale.
const ANSWER_WAIT: Duration = Duration::from_secs(2);
const RECORD_POLL: Duration = Duration::from_millis(100);

/// A server on this computer: its address without the token, and its launch token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalServer {
    pub origin: String,
    pub port: u16,
    pub token: String,
}

/// The server's address in a text (`http://127.0.0.1:<port>/#token=<token>`), spaces around it allowed.
pub fn find(line: &str) -> Option<LocalServer> {
    let start = line.find(PREFIX)?;
    let rest = &line[start..];
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    let digits = &rest[PREFIX.len()..end];
    let digit_count = digits.bytes().take_while(u8::is_ascii_digit).count();
    let port: u16 = digits[..digit_count].parse().ok()?;
    let token = digits[digit_count..].strip_prefix(TOKEN_MARK)?;
    if token.is_empty() {
        return None;
    }
    Some(LocalServer { origin: format!("{PREFIX}{port}"), port, token: token.to_owned() })
}

/// Whether an origin is this computer's server (`http://127.0.0.1:<port>`): its port may change from start to start.
pub fn is_local_origin(origin: &str) -> bool {
    origin.strip_prefix(PREFIX).is_some_and(|port| !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()))
}

/// Where the server records itself: `$XDG_STATE_HOME/omp-app/instance.json` when that is an absolute path, else
/// `$HOME/.local/state/omp-app/instance.json`. None without a home.
pub fn instance_file(state_home: Option<&OsStr>, home: Option<&OsStr>) -> Option<PathBuf> {
    let state = match state_home {
        Some(path) if Path::new(path).is_absolute() => PathBuf::from(path),
        _ => Path::new(home.filter(|name| !name.is_empty())?).join(".local").join("state"),
    };
    Some(state.join("omp-app").join("instance.json"))
}

fn this_record() -> Option<PathBuf> {
    instance_file(std::env::var_os("XDG_STATE_HOME").as_deref(), std::env::var_os("HOME").as_deref())
}

/// Whether a process with this pid exists (its `/proc` entry; one of another account counts too).
fn is_alive(pid: i64) -> bool {
    pid > 0 && Path::new(&format!("/proc/{pid}")).exists()
}

/// The server a record names, when it parses and its process lives (whether it answers is not asked).
pub fn read_live(record: &Path) -> Option<LocalServer> {
    let value: serde_json::Value = serde_json::from_str(&fs::read_to_string(record).ok()?).ok()?;
    let pid = value.get("pid")?.as_i64()?;
    let server = find(value.get("url")?.as_str()?)?;
    is_alive(pid).then_some(server)
}

fn answers(port: u16, wait: Duration) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), wait).is_ok()
}

/// The server running on this computer: its record names a live process whose port answers.
pub fn running() -> Option<LocalServer> {
    let server = read_live(&this_record()?)?;
    answers(server.port, ANSWER_WAIT).then_some(server)
}

/// The `omp-app` command on the PATH, when the omp-app package (or another install of it) is here.
pub fn installed_command() -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).map(|dir| dir.join("omp-app")).find(|path| path.is_file())
}

/// Starts the server detached, as the Tauri window does: in the home folder, browser opening off, on the desktop port
/// when it is free; a session of its own and no input or output, so nothing that happens to this app reaches it. Then
/// waits for its record to name a server that answers (another instance already running counts too).
pub fn start(command: &Path, wait: Duration) -> Result<LocalServer, String> {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|path| path.is_dir()).ok_or("No home folder.")?;
    let mut child = Command::new(command);
    child
        .args([home.as_os_str(), OsStr::new("--no-open")])
        .current_dir(&home)
        .env("OMP_APP_PORT", DESKTOP_PORT)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    // SAFETY: the closure runs in the child between fork and exec, makes one system call and allocates nothing.
    unsafe {
        use std::os::unix::process::CommandExt;
        child.pre_exec(|| if libc::setsid() == -1 { Err(std::io::Error::last_os_error()) } else { Ok(()) });
    }
    child.spawn().map_err(|error| format!("{} did not start: {error}", command.display()))?;
    let record = this_record().ok_or("No home folder.")?;
    let deadline = Instant::now() + wait;
    loop {
        if let Some(server) = read_live(&record) {
            if answers(server.port, RECORD_POLL) {
                return Ok(server);
            }
        }
        if Instant::now() >= deadline {
            return Err("This computer's server did not start in time.".into());
        }
        std::thread::sleep(RECORD_POLL);
    }
}

/// This computer's time zone by name (`Asia/Shanghai`), "" when the system does not say.
pub fn time_zone() -> String {
    zone_of(std::env::var("TZ").ok().as_deref(), fs::read_link("/etc/localtime").ok().as_deref())
}

/// A zone's name from what `TZ` holds, else from the file `/etc/localtime` points to.
fn zone_of(set: Option<&str>, localtime: Option<&Path>) -> String {
    // A name, not a rule (`CST6CDT,M3.2.0,M11.1.0`) nor a file.
    let named = |name: &str| {
        let name = name.trim_start_matches(':');
        let fits = !name.is_empty()
            && name.len() <= 60
            && !name.starts_with('/')
            && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"/_+-".contains(&byte));
        fits.then(|| name.to_owned())
    };
    let linked = || {
        let (_, name) = localtime?.to_str()?.split_once("/zoneinfo/")?;
        named(name)
    };
    set.and_then(named).or_else(linked).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_time_zone_is_the_name_the_system_goes_by() {
        let linked = Some(Path::new("/usr/share/zoneinfo/Asia/Shanghai"));
        assert_eq!(zone_of(None, linked), "Asia/Shanghai");
        assert_eq!(zone_of(Some("America/Chicago"), linked), "America/Chicago");
        assert_eq!(zone_of(Some(":UTC"), linked), "UTC");
        assert_eq!(zone_of(Some(""), linked), "Asia/Shanghai");
        assert_eq!(zone_of(Some("CST6CDT,M3.2.0,M11.1.0"), linked), "Asia/Shanghai", "a rule is no name");
        assert_eq!(zone_of(None, Some(Path::new("/etc/zone"))), "");
        assert_eq!(zone_of(None, None), "");
    }

    #[test]
    fn an_address_with_its_token_names_the_server() {
        let found = find("  http://127.0.0.1:4317/#token=abc-123_x  \n").unwrap();
        assert_eq!(found, LocalServer { origin: "http://127.0.0.1:4317".into(), port: 4317, token: "abc-123_x".into() });
        assert_eq!(find("http://127.0.0.1:4317/#token="), None, "an empty token");
        assert_eq!(find("http://127.0.0.1:/#token=x"), None, "no port");
        assert_eq!(find("https://server.example:4451/"), None, "another computer");
    }

    #[test]
    fn the_record_is_under_the_state_folder_or_the_home() {
        assert_eq!(
            instance_file(Some(OsStr::new("/var/state")), Some(OsStr::new("/home/u"))),
            Some(PathBuf::from("/var/state/omp-app/instance.json"))
        );
        assert_eq!(
            instance_file(Some(OsStr::new("relative")), Some(OsStr::new("/home/u"))),
            Some(PathBuf::from("/home/u/.local/state/omp-app/instance.json"))
        );
        assert_eq!(instance_file(None, None), None);
    }

    #[test]
    fn a_record_of_a_process_that_ended_names_no_server() {
        let dir = std::env::temp_dir().join(format!("omp-local-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let record = dir.join("instance.json");
        let url = "http://127.0.0.1:4317/#token=t";
        fs::write(&record, serde_json::json!({ "pid": std::process::id(), "url": url }).to_string()).unwrap();
        assert_eq!(read_live(&record).map(|server| server.port), Some(4317));
        fs::write(&record, serde_json::json!({ "pid": 0, "url": url }).to_string()).unwrap();
        assert_eq!(read_live(&record), None);
        fs::write(&record, "not json").unwrap();
        assert_eq!(read_live(&record), None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_this_computers_address_is_local() {
        assert!(is_local_origin("http://127.0.0.1:4317"));
        assert!(!is_local_origin("http://127.0.0.1:"));
        assert!(!is_local_origin("https://server.example:4451"));
    }
}
