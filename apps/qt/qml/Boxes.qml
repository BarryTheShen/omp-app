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
    function windowGone(own) { sessions = sessions.filter((each) => each !== own) }
    property var texts: ({})
    /** Each box's pictures (`BoxPictures.pictures`), until the app ends or shows another server (`picturesFor`). */
    property var pictures: ({})
    property string picturesFor: ""
    function picturesOf(key) { return pictures[key] ?? [] }
    function keepPictures(key, list) {
        if (key === "") return
        if (list.length > 0) pictures[key] = list
        else delete pictures[key]
    }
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
        hold(key, session.keptBox(key))
        session.followBox(key)
    }
    /** Another server, or the session only now: the boxes that show are that one's. */
    function again() {
        if (!session) return
        texts = ({})
        if (session.server !== "" && session.server !== picturesFor) {
            pictures = ({})
            picturesFor = session.server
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
                boxes.keepPictures("reply:" + thread, boxes.picturesOf("reply:" + id))
                boxes.keepPictures("reply:" + id, [])
                const written = boxes.text("reply:" + id)
                if (written === "") return
                boxes.keep("reply:" + thread, written)
                boxes.keep("reply:" + id, "")
            }
            function onPostFailed(from, words, why, pictures) {
                // Its window may show another server than the boxes do.
                const own = posts.modelData
                const here = boxes.session !== null && boxes.session.server === own.server
                const held = here && boxes.places[from] > 0 ? boxes.text(from) : own.keptBox(from)
                // Its pictures come first, as its words do.
                const back = JSON.parse(pictures)
                const after = back.length > 0 ? Attach.renumberImageMarkers(held, (n) => n + back.length) : held
                const text = held.trim() === "" ? words : words + "\n\n" + after
                if (!here) return own.boxChanged(from, text)
                boxes.keepPictures(from, back.concat(boxes.picturesOf(from)))
                boxes.keep(from, text)
                boxes.cameBack(from, text, "Not sent: " + why.replace(/\.$/, "") + ". Your words are back in the box.")
            }
        }
    }
}
