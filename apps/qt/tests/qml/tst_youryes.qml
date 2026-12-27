import QtQuick
import QtTest

// `YourYesSection`: what needs your yes, one a line, saved as a whole; what is typed stays while it is not.
Item {
    id: window
    width: 600
    height: 600

    // A server that answers when the test says so.
    QtObject {
        id: session
        property bool has: true
        property string kept: ""
        property var asked: []
        signal portAnswered(string tag, bool failed, string answer)
        signal yourYesChanged()
        readonly property var serverCan: has ? ["host.your-yes"] : []
        function keptAnswer() { return kept }
        function portCall(tag, port, method, args) { asked = asked.concat([{ tag: tag, method: port + "." + method, args: JSON.parse(args) }]) }
        function answer(value) {
            const [first, ...rest] = asked
            asked = rest
            portAnswered(first.tag, typeof value === "string", typeof value === "string" ? value : JSON.stringify(value))
        }
    }
    QtObject { id: held; property var said: null; property var typed: null }
    Component { id: made; YourYesSection { width: 600; last: held } }

    TestCase {
        name: "YourYes"
        when: windowShown
        property var section
        readonly property var standard: ["Paying", "Sending"]

        function find(name, item) {
            for (const child of (item ?? section).children) {
                if (child.visible && child.Accessible.name === name) return child
                const under = child.visible ? find(name, child) : null
                if (under !== null) return under
            }
            return null
        }
        function says(words, item) {
            return Array.from((item ?? section).children).some((child) => child.visible && (child.text === words || says(words, child)))
        }
        readonly property var field: () => find("What needs your yes, one a line")
        readonly property var save: () => find("Save what needs your yes")
        readonly property var reset: () => find("Use the app's list")
        function type(text) { field().text = text }

        function init() {
            session.has = true
            session.kept = ""
            session.asked = []
            held.said = null
            held.typed = null
            section = made.createObject(window)
        }
        function cleanup() { section.destroy() }

        function test_aChangedListIsSaved() {
            verify(!section.shows)
            session.answer({ lines: ["Paying"], standard: standard, lost: false })
            verify(section.shows)
            compare(session.asked.length, 0)
            compare(field().text, "Paying")
            verify(!save().enabled)
            type("Paying\n\n  Deleting my files ")
            verify(save().enabled)
            // Blank lines alone are no change.
            type("Paying\n\n")
            verify(!save().enabled)
            type("Paying\n\n  Deleting my files ")
            mouseClick(save())
            compare(session.asked[0].method, "A0.yourYes.save")
            compare(session.asked[0].args, { lines: ["Paying", "Deleting my files"] })
            // On its way, a second press sends nothing.
            verify(!save().enabled)
            session.answer({ lines: ["Paying", "Deleting my files"], standard: standard, lost: false })
            compare(field().text, "Paying\nDeleting my files")
            verify(!save().enabled)
        }
        function test_whatIsTypedWhileItIsSavedStays() {
            session.answer({ lines: ["Paying"], standard: standard, lost: false })
            type("Paying\nMine")
            mouseClick(save())
            type("Paying\nMine\nYours")
            session.answer({ lines: ["Paying", "Mine"], standard: standard, lost: false })
            compare(field().text, "Paying\nMine\nYours")
            verify(save().enabled)
        }
        function test_oneNotTakenSaysWhy() {
            session.answer({ lines: ["Paying"], standard: standard, lost: false })
            type(Array(22).join("One\n"))
            mouseClick(save())
            compare(session.asked.length, 0)
            verify(says("At most 20 lines."))
            type(Array(202).join("x"))
            mouseClick(save())
            compare(session.asked.length, 0)
            verify(says("“" + Array(31).join("x") + "…” is longer than 200 letters."))
            type("Mine")
            mouseClick(save())
            session.answer("No link.")
            verify(says("Not saved: No link."))
            compare(field().text, "Mine")
            verify(save().enabled)
        }
        function test_theAppsOwnListIsPutBackToBeSaved() {
            session.answer({ lines: standard, standard: standard, lost: false })
            verify(!reset().enabled)
            type("Mine")
            mouseClick(reset())
            compare(field().text, "Paying\nSending")
            verify(!reset().enabled && !save().enabled)
        }
        function test_aListAProgramChangedIsSaidAndCanBeSavedAsItIs() {
            session.answer({ lines: standard, standard: standard, lost: true })
            verify(says("Your list was changed by a program on the app's computer. The app's own list holds until you save yours again."))
            verify(save().enabled)
        }
        function test_aChangeElsewhereShowsUnlessYouType() {
            session.answer({ lines: ["Paying"], standard: standard, lost: false })
            session.yourYesChanged()
            session.answer({ lines: ["Sending"], standard: standard, lost: false })
            compare(field().text, "Sending")
            type("Mine")
            session.yourYesChanged()
            session.answer({ lines: ["Paying"], standard: standard, lost: false })
            compare(field().text, "Mine")
            // Scrolled away and back.
            section.destroy()
            section = made.createObject(window)
            compare(field().text, "Mine")
        }
        function test_theListKnownLastShowsAtOnceAndAnOlderServerHasNone() {
            section.destroy()
            session.kept = JSON.stringify({ lines: ["Paying"], standard: standard, lost: false })
            section = made.createObject(window)
            tryVerify(() => section.shows)
            compare(field().text, "Paying")
            section.destroy()
            wait(1)
            session.has = false
            session.asked = []
            session.kept = ""
            held.said = null
            section = made.createObject(window)
            verify(!section.shows)
            compare(session.asked.length, 0)
            // Opened before the app was connected: it comes once the server said what it can.
            session.has = true
            compare(session.asked.length, 1)
            session.answer({ lines: ["Paying"], standard: standard, lost: false })
            verify(section.shows)
        }
        function test_tabGoesOnToSave() {
            session.answer({ lines: ["Paying"], standard: standard, lost: false })
            type("Mine")
            field().forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Tab)
            verify(save().activeFocus)
            keyClick(Qt.Key_Backtab)
            verify(field().activeFocus)
            compare(field().text, "Mine")
        }
    }
}
