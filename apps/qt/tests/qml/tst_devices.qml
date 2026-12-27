import QtQuick
import QtTest

// `DevicesSection`: Pair a new device shows a code to scan or one to type, never both, and asks for the device that scanned
// it in its place; an older server has only the code to type.
Item {
    id: window
    width: 700
    height: 700

    // A server that answers at once: what the shown code came to is the test's to say.
    QtObject {
        id: session
        property var has: []
        property var state: ({ state: "shown" })
        property int made: 0
        property var sent: []
        property var requests: []
        property var paired: []
        property var vouched: ({ mark: null, devices: [] })
        property string refuses: ""
        property string appVersion: ""
        property string presses: ""
        signal portAnswered(string tag, bool failed, string answer)
        function serverHas(capability) { return has.includes(capability) }
        function keptAnswer() { return "" }
        function qrRows(text) {
            const edge = "1".repeat(21)
            return JSON.stringify([edge].concat(Array(19).fill("1" + "0".repeat(19) + "1"), [edge]))
        }
        function portCall(tag, port, method, args) {
            const given = JSON.parse(args)
            sent = sent.concat([{ method: method, args: given }])
            if (method === refuses) return portAnswered(tag, true, "Not now.")
            if (method === "showCode") made += 1
            if (method === "answerCode") state = { state: given.allow ? "allowed" : "denied", name: state.name }
            const answer = method === "list" ? { devices: paired, requests: requests, thisDeviceId: paired.length > 0 ? paired[0].id : null }
                : method === "vouched" ? vouched
                : method === "showCode" ? { id: "code-" + made, link: "https://omp.example/#scan=SECRET" + made, expiresAt: "" }
                : method === "newCode" ? { code: "ABCD2345", expiresAt: "", address: "https://omp.example" }
                : method === "askedFrom" ? { requests: requests.map((request) => ({ id: request.id, place: "tailnet", machine: request.name })) }
                : method === "shownCode" || method === "answerCode" ? state : {}
            portAnswered(tag, false, JSON.stringify(answer))
        }
        function press(tag, change) {
            const one = JSON.parse(change)
            pressed = tag
            sent = sent.concat([{ method: one.steps[0][1], args: one.steps[0][2] }])
            presses = JSON.stringify([{ kind: one.kind, on: one.on, makes: one.makes }])
        }
        /** The press on its way, and what the server says to it. */
        property string pressed: ""
        function settle(failed, answer) {
            presses = ""
            portAnswered(pressed, failed, answer)
        }
        function calls(method) { return sent.filter((call) => call.method === method).map((call) => call.args) }
    }
    Component { id: section; DevicesSection { width: window.width } }
    Component { id: apart; Window { width: 700; height: 700; DevicesSection { width: 700 } } }

    TestCase {
        name: "Devices"
        when: windowShown
        property var devices

        function init() {
            session.has = ["host.shown-codes"]
            session.state = { state: "shown" }
            session.sent = []
            session.made = 0
            session.refuses = ""
            session.paired = []
            session.presses = ""
            devices = section.createObject(window)
        }
        function cleanup() { if (devices !== null) devices.destroy() }

        function all(item, is, found) {
            for (const child of item.children) {
                if (!child.visible) continue
                // A button's own words are not one more.
                if (is(child)) found.push(child)
                else all(child, is, found)
            }
            return found
        }
        function words(item) { return String(item.text ?? "").replace(/<[^>]+>/g, "") }
        /** What stands there and says `said`, by its words or its name. */
        function shown(said) { return all(devices, (item) => words(item) === said || item.Accessible.name === said, []) }
        function has(part) { return all(devices, (item) => words(item).includes(part), []).length > 0 }
        function press(name) {
            compare(shown(name).length, 1, name)
            waitForRendering(devices)
            mouseClick(shown(name)[0])
        }
        /** The session's 21 squares, a dark ring, stand black on white in the middle of `code`, `cell` pixels each. */
        function drawn(code, cell) {
            const middle = code.width / 2, half = Math.floor(cell / 2)
            const from = Math.floor((code.width - 21 * cell) / 2) + half, last = from + 20 * cell
            // Of the whole window: a Canvas is not in a picture of itself alone.
            const is = (image, x, y, color) => {
                const at = code.mapToItem(window, x, y)
                return String(image.pixel(at.x, at.y)) === color
            }
            tryVerify(() => is(grabImage(window), from, middle, "#000000"))
            const image = grabImage(window)
            for (const [x, y] of [[last, middle], [middle, from], [middle, last]]) verify(is(image, x, y, "#000000"))
            for (const [x, y] of [[from + cell, middle], [from - cell, middle], [last + cell, middle], [middle, 1], [1, middle]]) verify(is(image, x, y, "#ffffff"))
        }
        readonly property string picture: "QR code for the new device to scan"
        readonly property var asks: ({ state: "asks", requestId: "r1", name: "My <b>phone", kind: "iphone-app", number: "042917", machine: "pixel" })

        function test_theCodeToScanIsBlackOnWhiteAndNamedNowhere() {
            press("Pair a new device")
            compare(shown(picture).length, 1)
            // Its words stand beside it where there is room.
            const beside = () => all(devices, (item) => words(item).startsWith("In the omp app"), [])[0].mapToItem(shown(picture)[0], 0, 0)
            tryVerify(() => beside().x === 220 && beside().y < 200)
            devices.width = 350
            tryVerify(() => beside().x === 0 && beside().y === 220)
            verify(!has("ABCD-2345"))
            drawn(shown(picture)[0], 7)
            const told = all(devices, (item) => /scan=|SECRET/.test([item.text, item.objectName, item.Accessible.name, item.Accessible.description].join(" ")), [])
            compare(told.length, 0)
        }
        function test_aCodeToTypeStandsInItsPlaceAndEndsIt() {
            press("Pair a new device")
            press("Type a code instead")
            verify(has("ABCD-2345"))
            verify(has("On the new device, open https://omp.example and enter this code."))
            compare(shown(picture).length, 0)
            compare(session.calls("hideCode"), [{ id: "code-1" }])
            press("New code")
            compare(session.calls("newCode").length, 2)
            press("Scan a code instead")
            compare(shown(picture).length, 1)
            verify(!has("ABCD-2345"))
            compare(session.made, 2)
        }
        function test_noCodeToTypeLeavesTheOneToScanWithWhy() {
            press("Pair a new device")
            session.refuses = "newCode"
            press("Type a code instead")
            compare(shown(picture).length, 1)
            compare(shown("Not now.").length, 1)
        }
        function test_aDeviceThatScannedItIsAskedForInItsPlaceAndLetIn() {
            press("Pair a new device")
            session.state = asks
            tryVerify(() => shown("042 917").length === 1, 3000)
            compare(shown(picture).length, 0)
            // Its own words are shown as they are.
            verify(all(devices, (item) => String(item.text).startsWith("<b>My &lt;b>phone</b> (iPhone app) on pixel scanned the code and asks to pair."), []).length === 1)
            press("Allow")
            compare(session.calls("answerCode"), [{ id: "code-1", requestId: "r1", allow: true }])
            compare(all(devices, (item) => item.text === "My <b>phone is paired.", []).length, 1)
            press("Pair another device")
            compare(session.calls("hideCode"), [{ id: "code-1" }])
            compare(session.made, 2)
        }
        function test_oneTurnedDownAndTwoThatScannedIt() {
            press("Pair a new device")
            session.state = Object.assign({}, asks, { name: "Phone", machine: null })
            tryVerify(() => shown("Deny").length === 1, 3000)
            press("Deny")
            compare(session.calls("answerCode")[0].allow, false)
            compare(shown("Phone was turned down.").length, 1)
            session.state = { state: "shown" }
            press("New code")
            session.state = { state: "twice" }
            tryVerify(() => has("Two devices scanned this code, so neither was let in."), 3000)
            compare(shown("Allow").length, 0)
            compare(shown("New code").length, 1)
        }
        function test_theCodeEndsWithItsPage() {
            press("Pair a new device")
            press("Close")
            compare(shown(picture).length, 0)
            compare(session.calls("hideCode"), [{ id: "code-1" }])
            // Settings closed over it.
            press("Pair a new device")
            devices.visible = false
            compare(session.calls("hideCode").length, 2)
            devices.visible = true
            compare(shown("Pair a new device").length, 1)
            // Another section in its place.
            press("Pair a new device")
            devices.destroy()
            devices = null
            tryVerify(() => session.calls("hideCode").length === 3)
        }
        function test_theCodeEndsWithItsWindow() {
            const own = apart.createObject(null)
            own.show()
            tryVerify(() => own.visibility !== Window.Hidden)
            const pane = own.contentItem.children[0]
            pane.pairNew()
            compare(session.made, 1)
            own.close()
            tryVerify(() => session.calls("hideCode").length === 1)
            own.destroy()
        }
        function test_theKeysReachEveryButton() {
            press("Pair a new device")
            session.state = asks
            tryVerify(() => shown("Allow").length === 1, 3000)
            const keys = () => devices.Window.window.activeFocusItem
            shown("Close")[0].forceActiveFocus(Qt.TabFocusReason)
            for (const name of ["Deny", "Allow", "Type a code instead"]) {
                keyClick(Qt.Key_Tab)
                compare(keys().text, name)
            }
            keyClick(Qt.Key_Backtab)
            keyClick(Qt.Key_Space)
            compare(session.calls("answerCode")[0].allow, true)
        }
        function test_thoseThatAskSayFromWhereAndWaitForEachOther() {
            devices.destroy()
            session.requests = ["one", "two"].map((id) => ({ id: id, name: id, kind: "browser", code: "123456" }))
            session.has = ["host.asked-from"]
            devices = section.createObject(window)
            tryVerify(() => shown("The server sees it come from two in your tailnet.").length === 1)
            waitForRendering(devices)
            mouseClick(shown("Deny")[0])
            compare(session.calls("deny"), [{ requestId: "one" }])
            compare(shown("Deny").length, 1)
            // Also once its answer is in, until a double click's other half is over (`session.presses`).
            session.requests = session.requests.slice(1)
            devices.read()
            verify(!shown("Deny")[0].enabled)
            session.presses = ""
            verify(shown("Deny")[0].enabled)
            session.requests = []
        }
        readonly property string notYet: "What is written on it does not count as your word yet"
        function withDevices(counting) {
            devices.destroy()
            session.has = ["host.quotes"]
            const device = (id, kind) => ({ id: id, name: id, kind: kind, pairedAt: "2026-12-26T10:00:00Z", lastSeenAt: null })
            session.paired = [device("laptop", "desktop-app"), device("phone", "iphone-app"), device("browser", "browser-relay")]
            session.vouched = { mark: "m1", devices: counting }
            devices = section.createObject(window)
        }
        function test_aDeviceThatDoesNotCountIsSaidToBeYours() {
            withDevices(["laptop"])
            // The browser the app drives writes nothing of yours.
            compare(all(devices, (item) => words(item).startsWith(notYet), []).length, 1)
            verify(has(notYet + ": it was let in by a command on the app's computer."))
            press("It is mine")
            compare(session.calls("vouchFor"), [{ deviceId: "phone" }])
            // From the press on, and back with why when it is refused.
            verify(!has(notYet))
            session.settle(true, "Not now.")
            verify(has(notYet) && has("Not now."))
            press("It is mine")
            session.settle(false, JSON.stringify({ mark: "m1", devices: ["laptop", "phone"] }))
            verify(!has(notYet) && !has("Not now."))
            // Read again once there is another device, not with each reading of the list.
            devices.read()
            compare(session.calls("vouched").length, 1)
            session.paired = session.paired.slice(0, 2)
            devices.read()
            compare(session.calls("vouched").length, 2)
        }
        function test_oneThatDoesNotCountItselfOnlySaysWhere() {
            withDevices(["phone"])
            verify(has(notYet + ". Say that it is yours on a device that counts."))
            compare(shown("It is mine").length, 0)
        }
        function test_withoutAMarkEveryDeviceCounts() {
            withDevices([])
            verify(has(notYet))
            session.vouched = { mark: null, devices: [] }
            session.paired = session.paired.slice(0, 2)
            devices.read()
            verify(!has(notYet))
            // An older server does not tell.
            session.has = []
            session.sent = []
            session.paired = session.paired.slice(0, 1)
            devices.read()
            compare(session.calls("vouched").length, 0)
        }
        function test_anOlderServerHasOnlyTheCodeToType() {
            session.has = []
            press("Pair a new device")
            compare(session.made, 0)
            verify(has("ABCD-2345"))
            verify(has("On the new device, open https://omp.example and enter this code, or scan the QR code."))
            verify(has("It works once, for 10 minutes."))
            const old = shown("QR code that opens the app and pairs with code ABCD-2345")
            compare(old.length, 1)
            compare(old[0].width, 160)
            drawn(old[0], 6)
            compare(shown("Type a code instead").length, 0)
            press("New code")
            compare(session.calls("newCode").length, 2)
        }
    }
}
