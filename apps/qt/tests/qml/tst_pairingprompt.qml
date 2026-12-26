import QtQuick
import QtTest

// `PairingPrompt`: every device that asks to pair stands in it, each with its digits, where it asks from and its buttons.
Item {
    id: window
    width: 700
    height: 700

    // A server whose answers to a press come when the test gives them.
    QtObject {
        id: session
        property var has: []
        property string pairingRequests: ""
        property string presses: ""
        property var sent: []
        property var told: []
        signal portAnswered(string tag, bool failed, string answer)
        function serverHas(capability) { return has.includes(capability) }
        function keptAnswer() { return "" }
        function notify(title, body) { told = told.concat([body]) }
        function portCall(tag, port, method) {
            portAnswered(tag, false, JSON.stringify({ requests: [
                { id: "1", place: "outside", machine: null }, { id: "2", place: "tailnet", machine: "<i>pixel" }
            ] }))
        }
        function press(tag, change) {
            const one = JSON.parse(change)
            sent = sent.concat([Object.assign({ tag: tag }, one)])
            presses = JSON.stringify([{ kind: one.kind, on: one.on, makes: one.makes }])
        }
    }
    PairingPrompt { id: prompt; session: session }

    TestCase {
        name: "PairingPrompt"
        when: windowShown

        function ask(id, name, code, more) { return Object.assign({ id: id, name: name, kind: "iphone-app", code: code, requestedAt: "", expiresAt: "" }, more) }
        readonly property var two: [ask("1", "iPhone", "111111"), ask("2", "iPhone", "222222", { framed: true })]
        function asks(requests) { session.pairingRequests = JSON.stringify(requests) }

        function init() {
            session.has = ["host.asked-from"]
            session.sent = []
            prompt.putAway = {}
        }
        function cleanup() {
            session.presses = ""
            asks([])
            compare(prompt.visible, false)
            prompt.moved.stop()
        }
        function all(item, is, found) {
            for (const child of item.children) {
                if (!child.visible) continue
                if (is(child)) found.push(child)
                else all(child, is, found)
            }
            return found
        }
        function words(part) { return all(prompt.contentItem, (item) => String(item.text ?? "").includes(part), []) }
        function buttons(name) { return all(prompt.contentItem, (item) => item.clicked !== undefined && item.text === name, []) }
        function press(button) {
            waitForRendering(prompt.contentItem)
            mouseClick(button)
        }

        function test_oneAloneHasTheWholePrompt() {
            session.has = []
            asks(two.slice(0, 1))
            verify(prompt.opened)
            compare(prompt.contentItem.Accessible.name, "A device wants to pair")
            compare(words("<b>iPhone</b> (iPhone app) asks to pair with this app. Once paired, it can use the app as you").length, 1)
            compare(words("111 111").length, 1)
            // An older server does not say from where.
            compare(words("The server").length, 0)
            press(buttons("Deny")[0])
            compare(session.sent[0].steps, [["A0.devices", "deny", { requestId: "1" }]])
            compare(prompt.visible, false)
            // Refused, it is back with why.
            session.presses = ""
            session.portAnswered(session.sent[0].tag, true, "Not now.")
            verify(prompt.opened)
            compare(words("Not now.").length, 1)
        }
        function test_allThatWaitStandSideBySide() {
            asks(two)
            compare(prompt.contentItem.Accessible.name, "2 devices want to pair")
            compare(words("Allow only the one you are pairing now").length, 1)
            compare(words("111 111").length, 1)
            compare(words("222 222").length, 1)
            compare(words("<b>iPhone</b> (iPhone app) asks to pair. The server sees it come from outside your tailnet.").length, 1)
            // What the server calls that computer is shown as it is.
            compare(words("<b>iPhone</b> (iPhone app) asks to pair. The server sees it come from &lt;i>pixel in your tailnet.").length, 1)
            compare(words("It will hold this device's key.").length, 1)
            compare(buttons("Allow").map((button) => button.Accessible.description), ["iPhone, 111 111", "iPhone, 222 222"])
        }
        function test_oneAnsweredLeavesTheOthersWaitingForItsAnswer() {
            asks(two.concat([ask("3", "Tablet", "333333")]))
            const second = buttons("Allow")[1]
            press(second)
            compare(session.sent.length, 1)
            compare(session.sent[0].steps, [["A0.devices", "allow", { requestId: "2" }]])
            compare(words("222 222").length, 0)
            compare(prompt.contentItem.Accessible.name, "2 devices want to pair")
            const left = buttons("Allow").concat(buttons("Deny"))
            compare(left.length, 4)
            for (const button of left) {
                verify(!button.enabled)
                mouseClick(button)
            }
            compare(session.sent.length, 1)
            session.portAnswered(session.sent[0].tag, false, JSON.stringify({ requests: [two[0], ask("3", "Tablet", "333333")] }))
            // The answer to a press may be here before the other half of a double click.
            verify(!buttons("Allow")[0].enabled)
            session.presses = ""
            verify(buttons("Allow")[0].enabled)
            tryVerify(() => !prompt.moved.running)
            press(buttons("Deny")[1])
            compare(session.sent[1].steps, [["A0.devices", "deny", { requestId: "3" }]])
            // The last one has the whole prompt.
            compare(prompt.contentItem.Accessible.name, "A device wants to pair")
            compare(words("111 111").length, 1)
        }
        function test_oneThatComesUnderThePointerIsNotPressed() {
            asks(two.slice(0, 1))
            asks(two)
            press(buttons("Allow")[1])
            compare(session.sent, [])
            tryVerify(() => !prompt.moved.running)
            press(buttons("Allow")[1])
            compare(session.sent.length, 1)
        }
        function test_anotherThatAsksKeepsTheRowsThereWere() {
            asks(two)
            const first = buttons("Allow")[0]
            asks(two.concat([ask("3", "Tablet", "333333")]))
            compare(buttons("Allow").length, 3)
            verify(buttons("Allow")[0] === first)
        }
        function test_escPutsThemAllAwayAndOnlyANewOneComesBack() {
            asks(two)
            keyClick(Qt.Key_Escape)
            tryVerify(() => !prompt.visible)
            compare(session.sent, [])
            asks(two)
            verify(!prompt.visible)
            asks(two.concat([ask("3", "Tablet", "333333")]))
            verify(prompt.opened)
            compare(words("333 333").length, 1)
            compare(words("111 111").length, 0)
        }
        function test_theKeysReachEveryButtonAlsoOneOutOfSight() {
            asks(["1", "2", "3", "4", "5", "6"].map((id) => ask(id, "Device " + id, id.repeat(6))))
            verify(prompt.height <= window.height)
            const keys = () => prompt.contentItem.Window.window.activeFocusItem
            for (let row = 1; row <= 6; row += 1)
                for (const name of ["Deny", "Allow"]) {
                    keyClick(Qt.Key_Tab)
                    compare(keys().text, name)
                    compare(keys().Accessible.description, "Device " + row + ", " + String(row).repeat(3) + " " + String(row).repeat(3))
                    const at = keys().mapToItem(prompt.contentItem, 0, 0).y
                    verify(at >= 0 && at + keys().height <= prompt.contentItem.height)
                }
            keyClick(Qt.Key_Space)
            compare(session.sent[0].steps, [["A0.devices", "allow", { requestId: "6" }]])
            // The row is gone with its button; the keys stay in the prompt.
            keyClick(Qt.Key_Escape)
            tryVerify(() => !prompt.visible)
        }
    }
}
