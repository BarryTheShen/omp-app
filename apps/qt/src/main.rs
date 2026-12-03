//! omp app's desktop client on Qt Quick, with no web engine: the window is QML (`qml/`), drawn in the web app's theme
//! colours (`qml/Theme.qml`); the link to the server and everything else is Rust (`omp_core`, `session.rs`).

mod runtime;
mod session;

use cxx_qt_lib::{QGuiApplication, QQmlApplicationEngine, QUrl};

fn main() {
    let mut app = QGuiApplication::new();
    let mut engine = QQmlApplicationEngine::new();
    if let Some(engine) = engine.as_mut() {
        engine.load(&QUrl::from("qrc:/qt/qml/app/omp/desktop/qml/main.qml"));
    }
    if let Some(app) = app.as_mut() {
        app.exec();
    }
}
