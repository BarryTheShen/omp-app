import QtQuick
import QtTest

// `MessageToAll`: one message to all agents and chats. It stands in the list from the press on, is back in the box when the
// server refused it, and shows who has read it and what takes it back.
Item {
    id: window
    width: 900
    height: 700

    // A server that answers when the test says so.
    QtObject {
        id: server
        property string kept: ""
        property var asked: []
        signal portAnswered(string tag, bool failed, string answer)
        signal broadcastsChanged()
        signal serverChanged()
        function timeZone() { return "Asia/Shanghai" }
        function keptAnswer() { return kept }
        function portCall(tag, port, method, args) { asked = asked.concat([{ tag: tag, method: method, args: JSON.parse(args) }]) }
        /** Answers the first open call of `method`, with a value or with the words why not; gives what it was asked with. */
        function answer(method, value) {
            const one = asked.find((each) => each.method === method)
            asked = asked.filter((each) => each !== one)
            portAnswered(one.tag, typeof value === "string", typeof value === "string" ? value : JSON.stringify(value))
            return one.args
        }
    }
    property var wanted: []
    // As the window has it: made as it is first opened.
    Component {
        id: made
        Loader {
            active: false
            sourceComponent: MessageToAll {
                session: server
                nameOf: (id) => id.toUpperCase()
                onThreadWanted: (id, entry) => window.wanted.push([id, entry])
                onChatWanted: (id) => window.wanted.push([id])
            }
        }
    }

    TestCase {
        name: "MessageToAll"
        when: windowShown
        property var holder: null
        readonly property var dialog: holder === null ? null : holder.item
        readonly property double now: Date.now()

        function each(item, then) {
            for (const child of item.children) {
                if (!child.visible) continue
                then(child)
                each(child, then)
            }
        }
        /** The controls of a name: what the keys reach, and no label of the same words. */
        function all(name) {
            const found = []
            each(dialog.contentItem, (item) => { if (item.activeFocusOnTab && (item.Accessible.name || item.text) === name) found.push(item) })
            return found
        }
        function find(name) { return all(name)[0] ?? null }
        function says(words) {
            let found = false
            each(dialog.contentItem, (item) => { if (item.text === words) found = true })
            return found
        }
        /** The lines under the messages in the list, the newest first. */
        function stands() {
            const lines = []
            each(dialog.contentItem, (item) => { if (item.objectName === "to-all-stands") lines.push({ y: item.mapToItem(null, 0, 0).y, text: item.text }) })
            return lines.sort((a, b) => a.y - b.y).map((line) => line.text)
        }
        function one(id, fields) {
            return Object.assign({ id: id, call: "call-" + id, by: { kind: "person" }, text: "Words of " + id, quotes: [],
                to: { agents: true, chats: true }, at: now - 60000, until: null, takenBackAt: null, agents: [], chats: 0 }, fields)
        }
        readonly property var field: () => find("What they should know")
        readonly property var send: () => find("Send")

        function init() {
            server.kept = ""
            server.asked = []
            window.wanted = []
            holder = made.createObject(window)
            holder.active = true
        }
        function cleanup() {
            holder.destroy()
            holder = null
        }
        function show(sent) {
            dialog.show()
            tryCompare(dialog, "opened", true)
            server.answer("list", { broadcasts: sent })
            // They come in a few at a time.
            tryVerify(() => stands().length >= Math.min(3, sent.length))
        }

        function test_oneIsSentWithTheKeysAndStandsThereAtOnce() {
            show([one("b1", { chats: 2, agents: ["scout"] })])
            verify(field().activeFocus)
            verify(!send().enabled)
            compare(stands(), ["Counts until you take it back · Read by SCOUT and 2 chats"])
            keyClick("H")
            keyClick("i")
            verify(send().enabled)
            keyClick(Qt.Key_Return, Qt.ControlModifier)
            compare(field().text, "")
            verify(!send().enabled)
            tryVerify(() => stands().length === 2)
            compare(stands()[0], "Sending…")
            const asked = server.asked.find((each) => each.method === "send").args
            compare([asked.text, asked.to, asked.hours, asked.zone], ["Hi", { agents: true, chats: true }, 48, "Asia/Shanghai"])
            // Answered, it is the server's in the same place.
            server.answer("send", one("b2", { call: asked.call, text: "Hi", at: now }))
            tryVerify(() => stands()[0] === "Counts until you take it back · Nobody has read it yet")
            compare(stands().length, 2)
        }
        function test_whomItGoesToAndForHowLong() {
            show([])
            field().text = "Hi"
            mouseClick(find("Agents"))
            verify(send().enabled)
            mouseClick(find("Chats"))
            verify(!send().enabled)
            mouseClick(find("Agents"))
            verify(!says("Each new job of an agent reads it, until you take it back."))
            const counts = find("Counts for")
            compare(counts.displayText, "2 days")
            compare(counts.model, ["1 hour", "1 day", "2 days", "1 week", "No limit"])
            counts.activated(4)
            compare(counts.displayText, "No limit")
            verify(says("Each new job of an agent reads it, until you take it back."))
            mouseClick(send())
            const asked = server.asked.find((each) => each.method === "send").args
            compare([asked.to, asked.hours], [{ agents: true, chats: false }, null])
            // The next one begins anew.
            verify(find("Chats").checked)
            compare(counts.displayText, "2 days")
        }
        function test_oneRefusedComesBackAlsoWhenTheDialogIsClosed() {
            show([])
            field().text = "First"
            mouseClick(send())
            const first = server.asked.find((each) => each.method === "send").args.call
            server.answer("send", "No link.")
            compare(field().text, "First")
            verify(says("Not sent: No link."))
            verify(!says("Sent"))
            // The same message: were it there after all, the server takes it once.
            mouseClick(send())
            compare(server.asked.find((each) => each.method === "send").args.call, first)
            verify(!says("Not sent: No link."))
            // Closed, with other words typed since: both are there, and it opens again.
            field().text = "Second"
            dialog.close()
            tryCompare(dialog, "visible", false)
            server.answer("send", "No link.")
            tryCompare(dialog, "opened", true)
            compare(field().text, "First\n\nSecond")
            verify(says("Not sent: No link."))
        }
        function test_whatIsTypedStaysWhileItIsClosed() {
            show([])
            field().text = "Half a"
            dialog.close()
            tryCompare(dialog, "visible", false)
            dialog.show()
            tryCompare(dialog, "opened", true)
            compare(field().text, "Half a")
        }
        function test_oneIsTakenBack() {
            show([one("b1"), one("b2", { at: now - 120000, takenBackAt: now - 90000 }), one("b3", { at: now - 180000, until: now - 60000 })])
            verify(stands()[1].startsWith("Taken back "))
            verify(stands()[2].startsWith("Over since "))
            // Only one that counts can be.
            compare(all("Take back").length, 1)
            mouseClick(find("Take back"))
            tryVerify(() => stands()[0].startsWith("Taken back "))
            compare(find("Take back"), null)
            server.answer("takeBack", "No link.")
            tryVerify(() => stands()[0].startsWith("Counts until you take it back"))
            verify(says("Not taken back: No link."))
            mouseClick(find("Take back"))
            verify(!says("Not taken back: No link."))
            compare(server.answer("takeBack", one("b1", { takenBackAt: now })).id, "b1")
            tryVerify(() => stands()[0].startsWith("Taken back "))
        }
        function test_changesThatComeTogetherAreReadOnce() {
            show([one("b1")])
            compare(server.asked.length, 0)
            for (let time = 0; time < 5; time += 1) server.broadcastsChanged()
            compare(server.asked.length, 1)
            // One was sent since: what was read before it is older, and is read again.
            field().text = "Hi"
            mouseClick(send())
            server.answer("send", one("b2", { at: now }))
            server.answer("list", { broadcasts: [one("b1", { chats: 1 })] })
            tryVerify(() => stands().length === 2)
            compare(server.asked.map((each) => each.method), ["list"])
            server.answer("list", { broadcasts: [one("b2", { at: now, chats: 1 }), one("b1", { chats: 1 })] })
            tryVerify(() => stands()[0].endsWith("Read by 1 chat"))
            compare(server.asked.length, 0)
            // Closed, it reads nothing.
            dialog.close()
            tryCompare(dialog, "visible", false)
            server.broadcastsChanged()
            compare(server.asked.length, 0)
        }
        function test_theLastOnesShowAtOnceAndAFailedReadingSaysWhy() {
            server.kept = JSON.stringify({ broadcasts: [one("b1")] })
            dialog.show()
            tryVerify(() => stands().length === 1)
            tryVerify(() => server.asked.length === 1)
            server.answer("list", "No link.")
            compare(stands().length, 1)
            verify(!says("No link."))
            // Another server's are not these.
            server.kept = ""
            server.serverChanged()
            verify(!says("Sent"))
            server.broadcastsChanged()
            server.answer("list", "No link.")
            verify(says("Sent"))
            verify(says("No link."))
        }
        function test_aQuoteGoesToWhereItStands() {
            show([one("b1", { by: { kind: "agent", id: "scout", name: "Scout" }, quotes: [{ thread: "t1", entry: "e2", title: "The letter", at: now, words: "Yes." }] })])
            let quote = null
            each(dialog.contentItem, (item) => { if (item.objectName === "quote") quote = item })
            mouseClick(quote)
            compare(window.wanted, [["t1", "e2"]])
            tryCompare(dialog, "visible", false)
        }
        function test_aLongListScrollsUnderTheForm() {
            const many = []
            for (let at = 0; at < 50; at += 1) many.push(one("b" + at, { at: now - at * 60000 }))
            show(many)
            tryVerify(() => stands().length > 2)
            wait(200)
            verify(dialog.height <= window.height - 32, "the dialog is " + dialog.height + " high")
            let list = null
            each(dialog.contentItem, (item) => { if (item.objectName === "to-all-sent") list = item })
            verify(list.contentHeight > list.height)
            verify(list.height > 100)
            verify(stands().length < 50)
        }
    }
}
