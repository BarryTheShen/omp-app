//! omp app's desktop client on Qt Quick (no web engine). Spike N0: a window with a long chat list (Markdown, code), a
//! message box and a frame counter, to check on the person's own desktop what the web-engine builds failed at: smooth
//! resize at a fractional scale on Wayland, input methods (fcitx5) and the app's own shortcuts.

mod transcript;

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
