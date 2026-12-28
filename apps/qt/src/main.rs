//! Lantern Bay's desktop client on Qt Quick, with no web engine: the window is QML (`qml/`), drawn in the web app's theme
//! colours (`qml/Theme.qml`); the link to the server and everything else is Rust (`omp_core`, `session.rs`).
//!
//! One app at a time (`omp_core::instance`): a second launch hands its `omp-app://` link (or nothing) to the app already
//! running, which brings its window forward, and ends. Quitting the app leaves this computer's server running.

mod access_hub;
mod applog;
mod clipboard;
mod formulas;
mod light_copy;
mod pace;
mod palette;
mod robot;
mod runtime;
mod session;
mod zone;

use cxx_qt_lib::{QGuiApplication, QQmlApplicationEngine, QString, QUrl};
use omp_core::{chat_link, instance};

fn main() {
    // Qt's JavaScript garbage collector runs whole, not in steps: the incremental one (Qt 6.8 and later) crashed the app
    // in its marking (`QV4::MarkStack::drain`, SIGSEGV) as a big chat's list and Workbench arrived over a slow link, two
    // runs out of two; with it off, none (Dec 19, from delta). Qt documents 0 as "not incremental"
    // (https://doc.qt.io/qt-6/qtqml-javascript-finetuning.html); MuseScore and KDE ship the same workaround. A value the
    // person set stays. Set first, before any thread starts, so nothing reads the environment meanwhile.
    if std::env::var_os("QV4_GC_TIMELIMIT").is_none() {
        std::env::set_var("QV4_GC_TIMELIMIT", "0");
    }
    pace::ffi::keep_little();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let link = args.iter().find(|arg| chat_link::parse(arg).is_some()).cloned();
    let line = match (&link, args.iter().any(|arg| arg == instance::NEW_WINDOW)) {
        (Some(link), _) => link.as_str(),
        (None, true) => instance::NEW_WINDOW,
        (None, false) => instance::FOCUS,
    };
    if let Some(path) = instance::socket_path() {
        match instance::claim(&path, line) {
            Ok(instance::Launch::Handed) => return,
            Ok(instance::Launch::First(listener)) => session::keep_launch(Some(listener), link),
            // No socket: this app runs alone, as it would anyway.
            Err(_) => session::keep_launch(None, link),
        }
    }
    // Qt's messages go to the app's own log as well, from before the window loads (`applog.rs`).
    applog::install();
    // Qt's web view (widgets only) wants its set-up before the application exists.
    applog::ffi::init_web_engine();
    let mut app = QGuiApplication::new();
    // The window belongs to the launcher entry `omp-desktop.desktop` (its Wayland app id): the dock shows its icon
    // and name rather than a gear.
    QGuiApplication::set_desktop_file_name(&QString::from("omp-desktop"));
    // What the person did, as probe lines in the app's log (`applog.cpp`).
    applog::install_probes();
    omp_core::probe::set_sink(|kind, fields| applog::ffi::log_probe(kind, &fields.to_string()));
    applog::ffi::use_app_icon();
    robot::install();
    // Beside the window's own start, which takes a second.
    session::begin_link();
    let mut engine = QQmlApplicationEngine::new();
    if let Some(mut engine) = engine.as_mut() {
        pace::ffi::prepare_engine(engine.as_mut());
        // Before a box takes a picture.
        if let Some(boxes) = omp_core::kept_boxes::KeptBoxes::here() {
            boxes.tidy();
        }
        if let Some(dir) = omp_core::voice::dir() {
            omp_core::voice::tidy(&dir);
        }
        engine.load(&QUrl::from("qrc:/qt/qml/app/omp/desktop/qml/main.qml"));
    }
    if let Some(app) = app.as_mut() {
        app.exec();
    }
    omp_core::kept::settle();
    applog::ffi::settle_app_log();
}
