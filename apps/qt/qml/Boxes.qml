pragma Singleton
import QtQuick
import "attach.mjs" as Attach

// What Workbench's boxes hold until it is sent, by the web's keys (`compose:<chat>`, `reply:<thread>`, `answers:…`,
// `new:<chat>`): one store for the side panel and the dashboard, so a reply begun in one goes on in the other. Each is
// kept as a chat's text is (`drafts.rs`): on this computer at once and on the server a moment later, where the web and the
// phone find it, and what they write shows here. A card's answers and the New thread form are kept as JSON, as there.
Item {
    id: boxes
    /** The open windows' sessions, newest last (`main.qml`). */
    property var sessions: []
    /** The one that keeps what they hold. It was the last window's for good: with that one closed, nothing was kept. */
    readonly property var session: sessions.length > 0 ? sessions[sessions.length - 1] : null
    function windowMade(own) { sessions = sessions.concat([own]) }
    function windowGone(own) {
        sessions = sessions.filter((each) => each !== own)
        // What it was sending up stops with it.
        const stopped = (file) => Object.assign({}, file, { progress: null, failed: "The window that sent it was closed.", again: true, by: null })
        for (const key of Object.keys(attached))
            attach(key, { files: attached[key].files.map((file) => (file.progress === null || file.by !== own ? file : stopped(file))) })
    }
    property var texts: ({})
    /**
     * What goes with each box's text (`{pictures, files}`), until it is sent or the app shows another server
     * (`attachedFor`); this computer keeps it as it keeps the text (`keepBoxAttachments`). A picture is `{kept, name,
     * mimeType, data, bytes, width, height, thumb}`, named in the text by its place; a file `{id, name, size, path,
     * progress, folder, by, failed, again}`: on its way from the window `by` while it has `progress`, else in `folder` of
     * the server, or `failed` says why not.
     */
    property var attached: ({})
    property string attachedFor: ""
    /** What is kept of each box looked at since the app began. */
    property var keptAs: ({})
    readonly property var nothing: ({ pictures: [], files: [] })
    function attachedTo(key) { return attached[key] ?? nothing }
    function attach(key, change) {
        if (key === "") return
        look(key)
        const next = Object.assign({}, attached)
        const holds = Object.assign({}, attachedTo(key), change)
        if (holds.pictures.length > 0 || holds.files.length > 0) next[key] = holds
        else delete next[key]
        attached = next
        keepAttached(key)
    }
    /** What a box held when the app ended is in it again. */
    function look(key) {
        if (session === null || session.server === "" || keptAs[key] !== undefined) return
        keptAs[key] = ""
        const back = session.keptBoxAttachments(key)
        if (back === "") return
        const next = Object.assign({}, attached)
        next[key] = JSON.parse(back)
        for (const file of next[key].files) file.again = (file.failed ?? "") !== "" && file.path !== null
        keptAs[key] = worth(next[key])
        attached = next
    }
    /** What of it is worth keeping: how far a file on its way is, is not. */
    function worth(holds) {
        if (holds.pictures.length === 0 && holds.files.length === 0) return ""
        return JSON.stringify({
            pictures: holds.pictures.map((picture) => ({ kept: picture.kept, name: picture.name, mimeType: picture.mimeType, bytes: picture.bytes })),
            files: holds.files.map((file) => ({
                name: file.name, size: file.size, path: file.path ?? "", folder: file.folder,
                waits: file.progress !== null || (file.failed ?? "") !== ""
            }))
        })
    }
    function keepAttached(key) {
        const now = worth(attachedTo(key))
        if (session === null || keptAs[key] === now) return
        keptAs[key] = now
        session.keepBoxAttachments(key, now === "" ? "{}" : now)
    }
    /** How far a file is (`session.boxFile`). */
    function fileMoved(id, change) {
        const key = Object.keys(attached).find((each) => attached[each].files.some((file) => file.id === id))
        if (key === undefined) return
        const now = change.problem === undefined ? change : { progress: null, failed: change.problem, again: true }
        attach(key, { files: attached[key].files.map((file) => file.id === id ? Object.assign({}, file, now) : file) })
    }
    /** A file that came back with a message that did not go: it is in the chat's folder already. */
    function heldFile(file) { return { id: 0, name: file.name, size: file.size, progress: null, folder: "", by: null } }
    /** How many places show each box (the side panel and the dashboard both may). */
    property var places: ({})
    /** The box `from` holds `text` again: a message that did not go is in front of what it held. */
    signal cameBack(string from, string text, string problem)
    /** What `key` holds came from this computer's copy or another device: a box that still shows `before` shows `next`. */
    signal changed(string key, string before, string next)

    function text(key) { return texts[key] ?? "" }
    /** A box's kept JSON, or undefined. */
    function value(key) {
        try { return text(key) === "" ? undefined : JSON.parse(text(key)) } catch (error) { return undefined }
    }
    /** Holds `text` here; false when it did already. */
    function hold(key, text) {
        if ((texts[key] ?? "") === text) return false
        const next = Object.assign({}, texts)
        if (text === "") delete next[key]
        else next[key] = text
        texts = next
        return true
    }
    /** Typed here. */
    function keep(key, text) { if (hold(key, text) && session) session.boxChanged(key, text) }
    function keepValue(key, value) { keep(key, value === undefined ? "" : JSON.stringify(value)) }
    /** Puts `words` in front of what the box `key` holds, whether it shows or not; not a second time (`withRestored`). */
    function putBefore(key, words) {
        const held = places[key] > 0 || session === null ? text(key) : session.keptBox(key)
        if (("\n\n" + held + "\n\n").includes("\n\n" + words + "\n\n")) return
        const next = [words, held].filter((each) => each.trim() !== "").join("\n\n")
        keep(key, next)
        changed(key, held, next)
    }
    /** What only this computer keeps of a box: one that writes to a chat's helper (`HelperBox.qml`). */
    function keptHere(key) { return session === null ? "" : session.keptHere(key) }
    function keepHere(key, text) { if (session !== null) session.keepHere(key, text) }

    function show(key) {
        places[key] = (places[key] ?? 0) + 1
        if (places[key] === 1 && session) follow(key)
    }
    function leave(key) {
        places[key] = (places[key] ?? 0) - 1
        if (places[key] > 0) return
        delete places[key]
        if (session) session.leaveBox(key)
    }
    function follow(key) {
        look(key)
        hold(key, session.keptBox(key))
        session.followBox(key)
    }
    /** Another server, or the session only now: the boxes that show are that one's. */
    function again() {
        if (!session) return
        texts = ({})
        if (session.server !== "" && session.server !== attachedFor) {
            attached = ({})
            keptAs = ({})
            attachedFor = session.server
        }
        for (const key of Object.keys(places)) {
            session.leaveBox(key)
            follow(key)
            changed(key, "", text(key))
        }
    }
    onSessionChanged: again()

    Connections {
        target: boxes.session
        function onServerChanged() { boxes.again() }
        function onBoxLoaded(key, text) {
            if (boxes.text(key) === "" && boxes.hold(key, text)) boxes.changed(key, "", text)
        }
        function onBoxFollowed(key, before, next) {
            if (boxes.text(key) === before && boxes.hold(key, next)) boxes.changed(key, before, next)
        }
    }
    // Each window tells what came of its own posts.
    Instantiator {
        model: boxes.sessions
        delegate: Connections {
            id: posts
            required property var modelData
            target: modelData
            /** A thread that was open under its stand-in goes on as the server's: what is written in it moves along. */
            function onPosted(id, thread, ms) {
                const holds = boxes.attached["reply:" + id]
                if (holds !== undefined) {
                    boxes.attach("reply:" + thread, holds)
                    boxes.attach("reply:" + id, boxes.nothing)
                }
                const written = boxes.text("reply:" + id)
                if (written === "") return
                boxes.keep("reply:" + thread, written)
                boxes.keep("reply:" + id, "")
            }
            function onBoxFile(id, change) { boxes.fileMoved(id, JSON.parse(change)) }
            function onPostFailed(from, message, why, pictures) {
                // Its files are named in its text (`withAttached`).
                const part = Attach.splitAttached(message)
                const words = part.text
                // Its window may show another server than the boxes do.
                const own = posts.modelData
                const here = boxes.session !== null && boxes.session.server === own.server
                const held = here && boxes.places[from] > 0 ? boxes.text(from) : own.keptBox(from)
                // Its pictures come first, as its words do.
                const back = JSON.parse(pictures)
                const after = back.length > 0 ? Attach.renumberImageMarkers(held, (n) => n + back.length) : held
                const text = [words, after].filter((each) => each.trim() !== "").join("\n\n")
                // The box of a server not shown here keeps its text alone, with the files named at its end.
                if (!here) return own.boxChanged(from, Attach.withAttached(text, part.files))
                const holds = boxes.attachedTo(from)
                boxes.attach(from, {
                    pictures: back.concat(holds.pictures),
                    files: part.files.map(boxes.heldFile).concat(holds.files)
                })
                boxes.keep(from, text)
                boxes.cameBack(from, text, "Not sent: " + why.replace(/\.$/, "") + ". Your words are back in the box.")
            }
        }
    }
}
