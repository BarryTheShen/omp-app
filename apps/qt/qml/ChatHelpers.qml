import QtQuick
import app.omp.desktop
import "vendor/helpers.mjs" as H
import "helperlist.mjs" as Rows

// The helpers of a chat unfolded in the list (the web's `sidebar/useHelpers.ts`): who works, as the server tells it while
// they show (`helpersTold`), and those that ended last, read as they unfold and again as their number changes.
QtObject {
    id: helpers
    required property var session
    /** `{threadId, sessionFile, working, recent}`, as the server counts them. */
    required property var chat
    /** Somebody aims at something in the list: the rows stay where they are. */
    property bool held: false
    /** Every minute anew, for the times. */
    property double minute: 0
    /** As omp says them: undefined until it was heard, null where no omp runs. */
    property var live: undefined
    property var ended: null
    property var agents: []
    /** They were all there: from then on they hold still for a hand. */
    property bool settled: false
    /** `{rows, total, coming}` for the list (JSON); empty before the first look. */
    property string shown: ""

    readonly property string asks: JSON.stringify([chat.sessionFile, chat.recent - chat.working])
    readonly property PortCalls calls: PortCalls {}
    readonly property Connections told: Connections {
        target: helpers.session
        function onHelpersTold(chat, agents) { if (chat === helpers.chat.threadId) helpers.live = JSON.parse(agents) }
        // What changed meanwhile was not told.
        function onStateChanged() { if (helpers.session.state === "connected") helpers.ask() }
    }
    property bool begun: false
    onAsksChanged: if (begun) ask()
    onChatChanged: look()
    onLiveChanged: look()
    onEndedChanged: look()
    onHeldChanged: look()
    onMinuteChanged: look()
    Component.onCompleted: {
        begun = true
        ask()
    }

    function ask() {
        calls.call("A1.sessionFileStore", "listSubagents", { sessionFile: chat.sessionFile, newest: H.HELPER_ROWS }, (listed) => {
            ended = { agents: [].concat(...listed.transcripts.map(H.endedAgent)), total: listed.total ?? listed.transcripts.length }
        }, () => {
            // Those that work show all the same; the next change asks again.
            if (ended === null) ended = { agents: [], total: 0 }
        })
        look()
    }
    function look() {
        const now = Date.now()
        const read = ended !== null && live !== undefined
        const next = H.helperRows(live ?? [], ended?.agents ?? [], agents, { working: chat.working, now: now })
        agents = held && settled ? H.inPlace(agents, next) : next
        if (read) settled = true
        shown = JSON.stringify({
            rows: Rows.rowsOf(chat.threadId, agents, now),
            total: ended?.total ?? null,
            coming: read ? 0 : Math.max(0, Math.min(H.HELPER_ROWS, chat.recent) - agents.length),
        })
    }
}
