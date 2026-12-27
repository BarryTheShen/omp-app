import QtQuick
import QtTest

// `PortsPanel`: a share stopped is gone from the press on, and Share waits where Stop was, so that a double click never
// shares it again.
Item {
    id: window
    width: 500
    height: 700

    // A server whose answers come when the test gives them.
    QtObject {
        id: session
        property string shares: JSON.stringify({ list: {
            address: "https://share.example",
            services: [service(3000), service(4000)],
            shares: [{ id: "s1", kind: "service", port: 3000, automatic: false, openedBy: [] }]
        } })
        property string sharesSaid: ""
        property string presses: ""
        property var sent: []
        signal portAnswered(string tag, bool failed, string answer)
        signal shareLinkMade(string id, string url, bool ended)
        function service(port) { return { port: port, program: "bun", threadId: "t", neverShare: false, startedAt: null } }
        function keptAnswer() { return "" }
        function setSharesShown() {}
        function readShares() {}
        function makeShareLink() {}
        function press(tag, change) {
            const one = JSON.parse(change)
            sent = sent.concat([Object.assign({ tag: tag }, one)])
            presses = JSON.stringify([{ kind: one.kind, on: one.on, makes: one.makes }])
        }
    }
    PortsPanel { id: ports; anchors.fill: parent; session: session; shown: true }

    TestCase {
        name: "PortsPanel"
        when: windowShown

        function buttons(item, name, found) {
            for (const child of item.children) {
                if (!child.visible) continue
                if (child.clicked !== undefined && child.text === name) found.push(child)
                buttons(child, name, found)
            }
            return found
        }
        function all(name) { return buttons(ports, name, []) }

        function test_aDoubleClickOnStopSharingDoesNotShareItAgain() {
            const stop = all("Stop sharing")
            compare(stop.length, 1)
            compare(all("Share").length, 1)
            mouseClick(stop[0])
            compare(session.sent.length, 1)
            compare(session.sent[0].steps, [["A0.shares", "stop", { id: "s1" }]])
            compare(all("Stop sharing").length, 0)
            const share = all("Share")
            compare(share.length, 2)
            compare(share.filter((button) => button.enabled).length, 1)
            for (const button of share.filter((one) => !one.enabled)) mouseClick(button)
            compare(session.sent.length, 1)
            // Refused, it is as it was, with why.
            session.presses = ""
            session.portAnswered(session.sent[0].tag, true, "No.")
            compare(all("Stop sharing").length, 1)
            compare(JSON.parse(session.sharesSaid), { text: "No.", failed: true })
        }

        function test_aPortBeingSharedSaysSo() {
            session.sent = []
            mouseClick(all("Share")[0])
            compare(session.sent[0].steps, [["A0.shares", "share", { port: 4000 }]])
            compare(all("Sharing\u2026").length, 1)
            verify(!all("Sharing\u2026")[0].enabled)
            const list = JSON.parse(session.shares).list
            session.presses = ""
            session.portAnswered(session.sent[0].tag, false, JSON.stringify(Object.assign(list, { shares: list.shares.concat([{ id: "s2", kind: "service", port: 4000, automatic: false, openedBy: [] }]) })))
            compare(all("Stop sharing").length, 2)
            compare(JSON.parse(session.sharesSaid).text, "Port 4000 is shared.")
        }
    }
}
