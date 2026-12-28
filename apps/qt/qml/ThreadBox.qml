import QtQuick
import "attach.mjs" as Attach
import "threads.mjs" as T

// The message box of a thread, and the one at the foot of a chat's Workbench (the web's `WorkbenchBox.tsx`): a chat's
// (`MessageBox.qml`), for a chat that need not be open here. Its text, pictures and files are kept under `keptKey` until
// they are sent (`Boxes`); the files go up into the folder of the chat that gets the message. What does not go comes back
// whole, in front of anything typed since.
MessageBox {
    id: threadBox
    /** What it is kept under: `compose:<chat>` for Workbench's own box, `reply:<thread>` for a thread's. */
    property string keptKey: ""
    /** The chat that gets its messages, whose folder takes its files; "" for none: pictures alone go along. */
    property string to: ""
    property string sendLabel: "Send"
    /** The text with each mention as its link: what is kept of it until it goes (`Workbench.qml`). */
    readonly property string whole: pointers.expanded(text)
    readonly property bool active: area.activeFocus
    /** The text to send, its files named in it, its pictures' markers numbered as `images`, and the text as it was typed. */
    signal going(string text, var images, string typed)

    /** Why the last one did not go, until the next. */
    property string notSent: ""
    readonly property var holds: Boxes.attachedTo(keptKey)
    /** Send was pressed while a file goes up: the message goes once that is there, as a chat's does. */
    property bool waits: false

    name: "thread"
    place: keptKey
    problem: notSent !== "" ? notSent : said
    waiting: waits ? "Sends once the files are uploaded" : ""
    pictures: holds.pictures
    files: holds.files
    takesFiles: to !== "" && session.serverCan.includes("host.chat-folder")
    onKeptKeyChanged: {
        moveOn()
        waits = false
        said = ""
    }

    function focusText() { area.forceActiveFocus() }
    /** Shows a kept text, a mention's link as its label. */
    function show(kept) { text = pointers.learn({ text: kept, caret: 0 }).text }
    /** What was typed at `typed` went: the box keeps what came after it, and starts afresh. */
    function clearSent(typed) {
        text = T.afterSend(text, typed)
        Boxes.attach(keptKey, Boxes.nothing)
        pointers.forget()
    }

    /** Why a file was not added, until the next one is or a message goes. */
    property string said: ""
    function took(answer) {
        if (answer === "") return false
        const result = JSON.parse(answer)
        said = result.tooLarge.length > 0 ? Attach.tooLargeText(result.tooLarge[0].name, result.tooLarge[0].size) : result.problem
        const first = pictures.length
        const rising = result.files.map((file) => Object.assign({ progress: 0, folder: "", by: session }, file))
        Boxes.attach(keptKey, { pictures: pictures.concat(result.added), files: files.concat(rising) })
        nameAdded(result.added.map((picture, index) => ({
            n: first + index + 1,
            size: picture.width === null ? null : { width: picture.width, height: picture.height }
        })))
        return true
    }
    function pictureBytes() { return pictures.reduce((sum, picture) => sum + session.pictureWeight(picture.kept ?? "", picture.bytes), 0) }
    readonly property string filesTo: takesFiles ? to : ""
    onAttached: (paths) => { if (paths.length > 0) took(session.attachToBox(keptKey, filesTo, JSON.stringify(paths), pictures.length, pictureBytes())) }
    takeCopied: () => took(session.pasteToBox(keptKey, filesTo, pictures.length, pictureBytes()))
    Connections {
        target: threadBox.session
        function onPictureReady(key, path) { if (key !== "" && key === threadBox.keptKey) threadBox.attached([path]) }
    }
    onPictureOut: (index) => {
        session.dropBoxPicture(pictures[index].data)
        Boxes.attach(keptKey, { pictures: pictures.filter((_, at) => at !== index) })
    }
    onFileOut: (index) => {
        const file = files[index]
        Boxes.attach(keptKey, { files: files.filter((_, at) => at !== index) })
        // One on its way up is stopped by the window that sends it.
        const by = file.progress === null ? session : file.by
        by.dropBoxFile(file.id, file.folder, file.name)
    }
    onFileAgain: (index) => {
        const file = files[index]
        session.sendBoxFileAgain(file.id, filesTo, file.path)
        Boxes.fileMoved(file.id, { progress: 0, failed: "", again: false, by: session })
    }

    onSend: go()
    function go() {
        if (!filled) return
        said = Attach.notUploaded(files)
        if (said !== "") {
            waits = false
            return
        }
        if (uploading) {
            waits = true
            return
        }
        waits = false
        const typed = text
        const kept = Attach.compactImageMarkers(typed, pictures.length)
        // One whose marker was deleted does not go.
        pictures.forEach((picture, at) => { if (!kept.keep.includes(at)) session.dropBoxPicture(picture.data) })
        const images = kept.keep.map((place) => ({ data: pictures[place].data, mimeType: pictures[place].mimeType }))
        const named = files.map((file) => ({ name: file.name, size: file.size }))
        going(Attach.withAttached(pointers.expanded(kept.text).trim(), named), images, typed)
    }
    // Once what changed has been taken in by everything (`ChatView.sendWaiting`).
    onUploadingChanged: Qt.callLater(goOn)
    function goOn() { if (waits && !uploading) go() }

    onSpoken: (text) => going(text, [], "")
    sendKey: BoxSend {
        label: threadBox.sendLabel
        tip: threadBox.waits ? threadBox.waiting : label + " (Enter)"
        enabled: threadBox.filled && !threadBox.waits
        turning: threadBox.waits
        onClicked: threadBox.go()
    }
}
