use cxx_qt_build::{CxxQtBuilder, QmlModule};

fn main() {
    CxxQtBuilder::new_qml_module(QmlModule::new("app.omp.desktop").qml_file("qml/main.qml"))
        .files(["src/transcript.rs"])
        .build();
}
