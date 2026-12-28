import QtQuick
import QtTest

// `AccessPanel`: a computer removed or turned off says so at the press.
Item {
    id: window
    width: 420
    height: 900

    // A server whose answers come when the test gives them.
    QtObject {
        id: session
        property string state: "connected"
        property string machinesProblem: ""
        property string presses: ""
        property string machines: JSON.stringify([
            { id: "m1", alias: "laptop", state: { on: false }, reach: [], lastSeenAt: null },
            { id: "m2", alias: "desk", state: { on: true, until: null }, reach: [], lastSeenAt: null }
        ])
        property var sent: []
        signal portAnswered(string tag, bool failed, string answer)
        signal accessEvent(string text)
        signal accessActivity(string text)
        signal accessAnswered(string tag, string text)
        signal accessFailed(string tag, string words)
        function keptAnswer() { return "" }
        function accessCall() {}
        function machinesCall(tag, method, args) { sent = sent.concat([{ tag: tag, method: method, args: JSON.parse(args) }]) }
        function press(tag, change) {
            const one = JSON.parse(change)
            sent = sent.concat([Object.assign({ tag: tag }, one)])
            presses = JSON.stringify([{ kind: one.kind, on: one.on, makes: one.makes }])
        }
    }
    AccessPanel { id: access; anchors.fill: parent; session: session }

    TestCase {
        name: "AccessPanel"
        when: windowShown

        function all(item, name, found) {
            for (const child of item.children) {
                if (!child.visible) continue
                if (child.text === name || child.Accessible.name === name) found.push(child)
                all(child, name, found)
            }
            return found
        }
        function shown(name) { return all(access, name, []) }

        function test_oneRemovedIsGoneAndBackWithWhyWhenRefused() {
            compare(shown("laptop").length, 1)
            mouseClick(shown("Remove")[0])
            mouseClick(shown("Remove laptop")[0])
            compare(session.sent[0].steps, [["A0.deviceAccess", "remove", { machineId: "m1" }]])
            compare(shown("laptop").length, 0)
            compare(shown("desk").length, 1)
            session.presses = ""
            session.portAnswered(session.sent[0].tag, true, "No.")
            compare(shown("laptop").length, 1)
            compare(shown("No.").length, 1)
        }
        function test_oneTurnedOffSaysSoBeforeTheServerDoes() {
            session.sent = []
            mouseClick(shown("Turn off")[0])
            compare(session.sent[0].args, { machineId: "m2" })
            compare(shown("desk is turning off.").length, 1)
            session.accessAnswered(session.sent[0].tag, JSON.stringify({ sent: true }))
            compare(shown("desk is turning off.").length, 1)
            session.accessAnswered(session.sent[0].tag, JSON.stringify({ sent: false }))
            compare(shown("desk is already off.").length, 1)
        }
    }
}
