//! The app's own log (`cpp/applog.cpp`): every message Qt and QML give, QML's errors among them, kept in
//! `app.log` in the app's state folder (`omp_core::applog`) besides stderr. Set first thing in `main`, so nothing said
//! before it is lost. The session tells the server about this run's errors (`tell_errors` in `session.rs`) and sends the
//! log's end when asked (`sendAppLog`).

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Instant;

#[cxx_qt::bridge]
pub mod ffi {
    unsafe extern "C++" {
        include!("applog.h");
        include!("misfits.h");

        /// Sends Qt's messages to the file at `path` too (made with its folder when missing), one line each.
        fn install_app_log(path: &str);

        /// Watches the app's windows and writes probe lines to the log: clicks with the control's name, key chords,
        /// focus, and the display server and scale at start. After the application is made. `step` hears what the
        /// person did, `moment` of a slow one (its kind, its fields as a JSON object, how many ms ago it began), `used`
        /// how long the app was used; `settle_files` waits for the app's own files, before a signal ends it.
        fn install_probes(step: fn(&str), moment: fn(&str, &str, f64), used: fn(f64), settle_files: fn());

        /// Waits until every line said so far is in the file: before the app ends.
        fn settle_app_log();

        /// Writes one probe line (`omp_core::probe`'s sink): its kind and its fields as a JSON object.
        fn log_probe(kind: &str, fields: &str);

        /// Marks what the app is doing now (a chat's rows applied, a thread's entries), named in the next `stall`
        /// line if the window stalls; on the window's thread.
        fn note_activity(kind: &str);

        /// Something went `px` pixels by itself under the person's eyes: a probe line and a moment for the server.
        fn note_jump(name: &str, px: f64, screen: &str);

        /// Looks for what does not fit in the windows whenever they stand still, and tells of it as of a jump; `is_new`:
        /// whether a place was not told today.
        fn watch_misfits(is_new: fn(&str) -> bool);

        /// Gives the windows the installed `omp-desktop` icon (X11's window switcher shows it).
        fn use_app_icon();

        /// Sets up Qt's web view, which runs a reply's widgets; before the application is made.
        fn init_web_engine();
    }
}

/// How far into the log this run's errors have been read: from where the log ended as the app started.
pub static READ_TO: AtomicU64 = AtomicU64::new(0);
/// How far into the log this run's probe lines have been sent to the server (`tell_probes` in `session.rs`).
pub static SENT_TO: AtomicU64 = AtomicU64::new(0);
/// The errors this run told the server, each once.
pub static TOLD: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
/// When the app started, for the probes' timings (`connected`, as `shown` in `applog.cpp`).
pub static STARTED: LazyLock<Instant> = LazyLock::new(Instant::now);

/// The server the log's lines are told to.
static TOLD_TO: Mutex<Option<String>> = Mutex::new(None);

/// The log's lines are told to `server` from here on. One the app was not linked with before hears nothing of what was
/// done until now: it may be somebody else's.
pub fn tell(server: &str) {
    let mut before = TOLD_TO.lock().unwrap();
    if before.as_deref().is_some_and(|before| before != server) {
        ffi::settle_app_log();
        let end = omp_core::kept::state_file(omp_core::applog::FILE)
            .and_then(|path| std::fs::metadata(path).ok())
            .map_or(0, |meta| meta.len());
        READ_TO.store(end, Ordering::SeqCst);
        SENT_TO.store(end, Ordering::SeqCst);
    }
    *before = Some(server.to_owned());
}

/// Keeps the app's log in its state folder; nothing when there is no home to keep it in.
pub fn install() {
    LazyLock::force(&STARTED);
    omp_core::kept::close_folders();
    if let Some(path) = omp_core::kept::state_file(omp_core::applog::FILE) {
        READ_TO.store(std::fs::metadata(&path).map_or(0, |meta| meta.len()), Ordering::SeqCst);
        SENT_TO.store(READ_TO.load(Ordering::SeqCst), Ordering::SeqCst);
        ffi::install_app_log(&path.to_string_lossy());
    }
}

/// Watches the app's windows (`applog.cpp`): its lines go to the log, and what the person did and noticed into the
/// recording (`omp_core::recorder`). After the application is made.
pub fn install_probes() {
    use omp_core::recorder;
    ffi::install_probes(
        |what| recorder::noted(what),
        |kind, fields, ago_ms| {
            let Ok(serde_json::Value::Object(mut moment)) = serde_json::from_str(fields) else { return };
            moment.insert("type".into(), kind.into());
            let now = Instant::now();
            let from = now.checked_sub(std::time::Duration::from_secs_f64(ago_ms.max(0.0) / 1000.0)).unwrap_or(now);
            recorder::event(moment, from);
        },
        |ms| recorder::used(ms),
        || omp_core::kept::settle(),
    );
    ffi::watch_misfits(omp_core::misfits::is_new);
}
