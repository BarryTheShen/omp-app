use cxx_qt_build::{CxxQtBuilder, QmlFile, QmlModule};

fn main() {
    CxxQtBuilder::new_qml_module(QmlModule::new("app.omp.desktop").qml_files([
        QmlFile::from("qml/main.qml"),
        QmlFile::from("qml/ChatView.qml"),
        QmlFile::from("qml/AskCard.qml"),
        QmlFile::from("qml/ModelChip.qml"),
        QmlFile::from("qml/ThinkingChip.qml"),
        QmlFile::from("qml/PlanChip.qml"),
        QmlFile::from("qml/Workbench.qml"),
        QmlFile::from("qml/ThreadView.qml"),
        QmlFile::from("qml/ThreadRow.qml"),
        QmlFile::from("qml/ThreadAsk.qml"),
        QmlFile::from("qml/PanelButton.qml"),
        QmlFile::from("qml/PdfPage.qml"),
        QmlFile::from("qml/RoundSend.qml"),
        QmlFile::from("qml/LinkLabel.qml"),
        QmlFile::from("qml/PairingPrompt.qml"),
        QmlFile::from("qml/ToolView.qml"),
        QmlFile::from("qml/ToolGroup.qml"),
        QmlFile::from("qml/AccessPanel.qml"),
        QmlFile::from("qml/UpdatePopup.qml"),
        QmlFile::from("qml/SmoothScroll.qml"),
        QmlFile::from("qml/ComposerMenu.qml"),
        QmlFile::from("qml/ChatListRow.qml"),
        QmlFile::from("qml/CodeBlock.qml"),
        QmlFile::from("qml/FileViewer.qml"),
        QmlFile::from("qml/MarkdownText.qml"),
        QmlFile::from("qml/WorkingLine.qml"),
        QmlFile::from("qml/Toast.qml"),
        QmlFile::from("qml/FailureRow.qml"),
        QmlFile::from("qml/RailButton.qml"),
        QmlFile::from("qml/AgentsPanel.qml"),
        QmlFile::from("qml/ProgressPanel.qml"),
        QmlFile::from("qml/JobsPanel.qml"),
        QmlFile::from("qml/UsagePanel.qml"),
        QmlFile::from("qml/QuestionsPanel.qml"),
        QmlFile::from("qml/PortsPanel.qml"),
        QmlFile::from("qml/FilesPanel.qml"),
        QmlFile::from("qml/asks.mjs"),
        QmlFile::from("qml/threads.mjs"),
        QmlFile::from("qml/meaning.mjs"),
        QmlFile::from("qml/keys.mjs"),
        QmlFile::from("qml/pairing.mjs"),
        QmlFile::from("qml/access.mjs"),
        QmlFile::from("qml/attach.mjs"),
        QmlFile::from("qml/sent.mjs"),
        QmlFile::from("qml/tools.mjs"),
        QmlFile::from("qml/look.mjs"),
        QmlFile::from("qml/update.mjs"),
        QmlFile::from("qml/scroll.mjs"),
        QmlFile::from("qml/triggers.mjs"),
        QmlFile::from("qml/chatlist.mjs"),
        QmlFile::from("qml/links.mjs"),
        QmlFile::from("qml/segments.mjs"),
        QmlFile::from("qml/working.mjs"),
        QmlFile::from("qml/details.mjs"),
        QmlFile::from("qml/usage.mjs"),
        QmlFile::from("qml/btw.mjs"),
        QmlFile::from("qml/ports.mjs"),
        QmlFile::from("qml/filetree.mjs"),
        QmlFile::from("qml/merge.mjs"),
        QmlFile::from("qml/Theme.qml").singleton(true),
        QmlFile::from("qml/ThemeData.qml").singleton(true),
        QmlFile::from("qml/Windows.qml").singleton(true),
    ]))
    // Agent access's tray icon, beside the QML that names it (`qml/Windows.qml`).
    .qrc_resources(["qml/icons/access-on.png"])
    .files(["src/session.rs", "src/clipboard.rs", "src/palette.rs"])
    // The message box's paste of a picture or of copied files reads Qt's clipboard (`src/clipboard.rs`).
    .qt_module("Gui")
    .include_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("cpp"))
    .cpp_file("cpp/clipboard.cpp")
    // Links in Markdown text in the theme's accent (`src/palette.rs`).
    .cpp_file("cpp/palette.cpp")
    .build();
}
