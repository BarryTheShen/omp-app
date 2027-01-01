//! A file the web app downloads (`apps/ui/src/downloads/store.ts`): the server streams it at a link
//! (`/download/<ticket>`), and the window saves it in the account's Downloads folder itself, so the page can show its
//! progress, stop it and say where it went. `curl` writes it to a hidden `.part` file beside its final name; its size
//! there is the progress; at the end it takes a name not taken yet (`downloads::unique_path`).

use std::collections::HashMap;
use std::ffi::OsStr;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

#[cfg(target_os = "linux")]
use gtk::gio;
#[cfg(target_os = "linux")]
use gtk::prelude::FileExt;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::downloads;

#[derive(Clone, PartialEq, Debug)]
enum State {
    Running,
    Saved(PathBuf),
    Failed(String),
    Cancelled,
}

struct Job {
    part: PathBuf,
    child: Option<Child>,
    state: State,
}

type Jobs = Mutex<HashMap<u64, Arc<Mutex<Job>>>>;

fn jobs() -> &'static Jobs {
    static JOBS: std::sync::OnceLock<Jobs> = std::sync::OnceLock::new();
    JOBS.get_or_init(Default::default)
}

static NEXT: AtomicU64 = AtomicU64::new(1);

/// Whether `url` is a download link of the server `page` shows: the same scheme, host and port, and a
/// `/download/<ticket>` path. The window downloads nothing else.
pub fn is_download_link(url: &str, page: &str) -> bool {
    let origin = |text: &str| -> Option<String> {
        let (scheme, rest) = text.split_once("://")?;
        if scheme != "http" && scheme != "https" {
            return None;
        }
        let host = rest.split(['/', '?', '#']).next()?;
        (!host.is_empty()).then(|| format!("{scheme}://{host}"))
    };
    let Some(from) = origin(url) else {
        return false;
    };
    let path = &url[from.len()..];
    let Some(ticket) = path.strip_prefix("/download/") else {
        return false;
    };
    origin(page).as_deref() == Some(from.as_str())
        && ticket.len() == 32
        && ticket
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// A file name the page gives, kept to its last part: never a path elsewhere.
pub fn plain_name(name: &str) -> String {
    let last = Path::new(name)
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("");
    if last.is_empty() || last == "." || last == ".." {
        "download".to_owned()
    } else {
        last.to_owned()
    }
}

/// Starts saving `url` as `name` in Downloads; returns its id for `download_status`.
#[tauri::command]
pub fn download_start(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
    name: String,
) -> Result<u64, String> {
    let page = window.url().map_err(|error| error.to_string())?;
    if !is_download_link(&url, page.as_str()) {
        return Err("Only download links of the app can be saved.".to_owned());
    }
    let folder =
        downloads::download_folder(app.path().download_dir().ok(), app.path().home_dir().ok())
            .ok_or("This account has no home folder for downloads.")?;
    std::fs::create_dir_all(&folder).map_err(|error| format!("{}: {error}", folder.display()))?;
    let name = plain_name(&name);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let part = folder.join(format!(".{name}.{id}.part"));
    let child = Command::new("curl")
        .args(["-fsSL", "--retry", "3", "--retry-all-errors", "-o"])
        .arg(&part)
        .arg(&url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start curl. {error}"))?;
    let job = Arc::new(Mutex::new(Job {
        part: part.clone(),
        child: Some(child),
        state: State::Running,
    }));
    jobs().lock().unwrap().insert(id, job.clone());
    std::thread::spawn(move || finish(&job, &folder, &name));
    Ok(id)
}

/// Watches curl until it ends, then names the file or says why it failed. A Cancel kills curl meanwhile
/// (`download_cancel`), under the same lock.
fn finish(job: &Arc<Mutex<Job>>, folder: &Path, name: &str) {
    loop {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let mut held = job.lock().unwrap();
        if held.state != State::Running {
            return;
        }
        let Some(child) = held.child.as_mut() else {
            return;
        };
        let ended = match child.try_wait() {
            Ok(None) => continue,
            Ok(Some(status)) => {
                let mut said = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut said);
                }
                Ok((status.success(), said.trim().to_owned()))
            }
            Err(error) => Err(error.to_string()),
        };
        held.child = None;
        let part = held.part.clone();
        held.state = match ended {
            Ok((true, _)) => {
                let to = downloads::unique_path(folder, OsStr::new(name), |path| path.exists());
                match std::fs::rename(&part, &to) {
                    Ok(()) => State::Saved(to),
                    Err(error) => State::Failed(format!("{}: {error}", to.display())),
                }
            }
            Ok((false, said)) => {
                let _ = std::fs::remove_file(&part);
                State::Failed(if said.is_empty() {
                    "The server did not send the file.".to_owned()
                } else {
                    said
                })
            }
            Err(error) => {
                let _ = std::fs::remove_file(&part);
                State::Failed(error)
            }
        };
        return;
    }
}

fn job(id: u64) -> Result<Arc<Mutex<Job>>, String> {
    jobs()
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| "This download does not exist.".to_owned())
}

/// How far a download is: bytes so far, and how it ended.
#[tauri::command]
pub fn download_status(id: u64) -> Result<Value, String> {
    let job = job(id)?;
    let held = job.lock().unwrap();
    Ok(match &held.state {
        State::Running => {
            json!({ "state": "running", "got": std::fs::metadata(&held.part).map(|m| m.len()).unwrap_or(0) })
        }
        State::Saved(path) => {
            json!({ "state": "saved", "got": std::fs::metadata(path).map(|m| m.len()).unwrap_or(0), "path": path })
        }
        State::Failed(error) => json!({ "state": "failed", "got": 0, "error": error }),
        State::Cancelled => json!({ "state": "cancelled", "got": 0 }),
    })
}

/// Stops a download that runs; its part file goes.
#[tauri::command]
pub fn download_cancel(id: u64) -> Result<(), String> {
    let job = job(id)?;
    let mut held = job.lock().unwrap();
    if held.state != State::Running {
        return Ok(());
    }
    held.state = State::Cancelled;
    if let Some(mut child) = held.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let _ = std::fs::remove_file(&held.part);
    Ok(())
}

/// Opens the folder a saved download is in, in the system's file manager.
#[tauri::command]
pub fn download_show(app: AppHandle, id: u64) -> Result<(), String> {
    let job = job(id)?;
    let State::Saved(path) = job.lock().unwrap().state.clone() else {
        return Err("This download is not saved yet.".to_owned());
    };
    let folder = path
        .parent()
        .map(Path::to_path_buf)
        .ok_or("The file has no folder.")?;
    open_folder(&app, folder)
}

#[cfg(target_os = "linux")]
fn open_folder(app: &AppHandle, folder: PathBuf) -> Result<(), String> {
    app.run_on_main_thread(move || {
        let uri = gio::File::for_path(&folder).uri();
        if let Err(error) =
            gio::AppInfo::launch_default_for_uri(&uri, None::<&gio::AppLaunchContext>)
        {
            eprintln!("omp app: could not open {}: {error}", folder.display());
        }
    })
    .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "linux"))]
fn open_folder(_app: &AppHandle, folder: PathBuf) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "explorer"
    };
    Command::new(opener)
        .arg(&folder)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const TICKET: &str = "abcdefghijklmnopqrstuvwxyz012345";

    #[test]
    fn only_a_download_link_of_the_windows_own_server_is_taken() {
        let page = "https://box.example:8443/?chat=1";
        assert!(is_download_link(
            &format!("https://box.example:8443/download/{TICKET}"),
            page
        ));
        assert!(!is_download_link(
            &format!("https://other.example:8443/download/{TICKET}"),
            page
        ));
        assert!(!is_download_link(
            &format!("http://box.example:8443/download/{TICKET}"),
            page
        ));
        assert!(!is_download_link(
            "https://box.example:8443/download/short",
            page
        ));
        assert!(!is_download_link(
            &format!("https://box.example:8443/elsewhere/{TICKET}"),
            page
        ));
        assert!(!is_download_link(
            &format!("file:///download/{TICKET}"),
            "file:///"
        ));
    }

    #[test]
    fn a_name_is_only_ever_a_file_name() {
        assert_eq!(plain_name("report.pdf"), "report.pdf");
        assert_eq!(plain_name("../../.bashrc"), ".bashrc");
        assert_eq!(plain_name("/etc/passwd"), "passwd");
        assert_eq!(plain_name(".."), "download");
        assert_eq!(plain_name(""), "download");
    }
}
