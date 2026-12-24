import QtQuick
import QtQuick.Dialogs
import "attach.mjs" as Attach

// Saves a file that a sent message names to this computer (its chip, as the web's downloads it): it is in the own folder
// (`local://`) of the chat the message went to.
Item {
    id: saver
    required property var session
    property string chat: ""
    property string name: ""
    property bool saving: false
    /** What came of it. */
    signal said(string text)
    visible: false

    /** Asks where to, then saves `name` of the folder of `chat`; "" for the chat open here. */
    function save(chat, name) {
        saver.chat = chat
        saver.name = name
        ask.active = true
        ask.item.selectedFile = session.homeFolder() + "/" + encodeURIComponent(name)
        ask.item.open()
    }
    Loader {
        id: ask
        active: false
        sourceComponent: FileDialog {
            title: "Download"
            fileMode: FileDialog.SaveFile
            currentFolder: saver.session.homeFolder()
            onAccepted: {
                const local = Attach.copiedPaths(String(selectedFile), "")[0]
                if (local === undefined) return
                saver.saving = true
                saver.session.downloadSent(saver.chat, saver.name, local)
            }
        }
    }
    Connections {
        target: saver.session
        enabled: saver.saving
        function onFilesActed(action, folder, path, detail, code, message) {
            if (action !== "download" || path !== saver.name) return
            saver.saving = false
            saver.said(code === "" && message === "" ? "Saved " + path + "." : "Could not save " + path + ": " + message)
        }
    }
}
