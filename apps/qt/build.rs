use cxx_qt_build::{CxxQtBuilder, QmlFile, QmlModule};

fn main() {
    CxxQtBuilder::new_qml_module(QmlModule::new("app.omp.desktop").qml_files([
        QmlFile::from("qml/main.qml"),
        QmlFile::from("qml/ChatView.qml"),
        QmlFile::from("qml/AskCard.qml"),
        QmlFile::from("qml/ModelChip.qml"),
        QmlFile::from("qml/ThinkingChip.qml"),
        QmlFile::from("qml/PlanChip.qml"),
        QmlFile::from("qml/asks.mjs"),
        QmlFile::from("qml/Theme.qml").singleton(true),
        QmlFile::from("qml/ThemeData.qml").singleton(true),
    ]))
    .files(["src/session.rs"])
    .build();
}
