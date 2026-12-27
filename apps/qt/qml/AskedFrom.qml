import QtQuick
import "pairing.mjs" as P

// Where each request that waits comes from, in words, as the server sees it (the web's `askedFrom.ts`): the name a device
// gives itself says nothing of that.
QtObject {
    id: from
    required property PortCalls calls
    property var requests: []
    /** Whether the server tells it; an older one does not. */
    property bool says: false
    property var known: ({})
    /** The words for request `id`: null from a server that does not say, "" until it has, so that they have their room. */
    function words(id) { return says ? known[id] ?? "" : null }

    onRequestsChanged: {
        says = session.serverCan.includes("host.asked-from")
        if (!says || requests.every((request) => known[request.id] !== undefined)) return
        calls.call("A0.devices", "askedFrom", {}, (answer) => {
            const next = {}
            for (const each of answer.requests) next[each.id] = P.fromWords(each)
            from.known = next
        }, () => {})
    }
}
