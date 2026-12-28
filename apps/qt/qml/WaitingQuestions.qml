import QtQuick
import "threads.mjs" as T

// The questions that wait on the person in every chat's threads (`A0.threads.waiting`), for the dashboard's list and the
// round that asks them one at a time: read once a question waits that is not among them. One that has no type any more
// waits no more; whoever shows them leaves it out.
Item {
    id: list
    visible: false
    /** The Workbench beside them (`Bench`): its types. */
    required property var bench
    required property var calls
    /** They are looked at: read while they are. */
    property bool live: true

    /** As the server gave them (`WaitingQuestion`); null until read. */
    property var questions: null
    /** Why they could not be read. */
    property string problem: ""
    property bool reading: false
    /** What waited as they were last asked for: a question the server does not name is not asked for again and again. */
    property string readFor: ""
    readonly property string waits: bench.session.questionTypes
    readonly property bool missing: questions !== null && bench.types !== null && T.isMissing(questions, bench.types)
    readonly property bool wanted: live && bench.types !== null
        && (questions === null || problem !== "" || (readFor !== waits && missing))
    /** They are all there, or as many as can be had. */
    readonly property bool whole: questions !== null && bench.types !== null
        && (!missing || problem !== "" || (readFor === waits && !reading))
    /** The link is back: what could not be read is read. */
    readonly property bool linked: bench.session.state === "connected"
    onLinkedChanged: if (linked) Qt.callLater(read)
    onWantedChanged: Qt.callLater(read)
    onWaitsChanged: Qt.callLater(read)
    Component.onCompleted: read()
    function read() {
        if (!wanted || reading) return
        reading = true
        readFor = waits
        calls.call("A0.threads", "waiting", {}, (answer) => {
            list.questions = answer.questions
            list.problem = ""
            list.reading = false
            Qt.callLater(list.read)
        }, (words) => {
            list.problem = words
            list.reading = false
        })
    }
}
