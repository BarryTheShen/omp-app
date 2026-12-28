import QtQuick
import QtTest

// `EntryQuotes`: your own words under what a chat posted say where and when you said them, and a press goes there.
Item {
    id: window
    width: 420
    height: 500

    property var wanted: []
    EntryQuotes {
        id: cards
        width: 420
        onThreadWanted: (id, entry) => window.wanted.push([id, entry])
        onChatWanted: (id) => window.wanted.push([id])
        quotes: []
    }

    TestCase {
        name: "EntryQuotes"
        when: windowShown

        readonly property double at: new Date(2026, 11, 26, 19, 2).getTime()
        function all() { return Array.from(cards.children).filter((child) => child.objectName === "quote") }
        function init() {
            window.wanted = []
            cards.quotes = [
                { thread: "t1", entry: "e2", title: "The letter", at: at, words: "It may go out on Friday,\nnot before." },
                { chat: "c1", title: null, at: at, question: "Who may send one?", later: "e9", words: "All" },
                { thread: "t2", title: null, at: null, words: null },
            ]
        }

        function test_whereAndWhen() {
            const [first, second, gone] = all()
            compare(first.Accessible.name, "You in “The letter” · Dec 26, 07:02 PM, It may go out on Friday,\nnot before.")
            compare(second.Accessible.name, "You answered “Who may send one?” in a chat · Dec 26, 07:02 PM · you answered anew since, All")
            compare(gone.Accessible.name, "You in a thread, What you wrote there is not kept any more.")
            // The words are whole, a line for each of theirs; those that are gone are muted.
            const words = (card) => card.contentItem.children[1]
            compare(words(first).lineCount, 2)
            verify(!words(first).truncated)
            verify(!Qt.colorEqual(words(first).color, words(gone).color))
            compare(words(gone).color, gone.contentItem.children[0].color)
        }

        function test_aPressGoesThere() {
            const [first, second, gone] = all()
            tryVerify(() => gone.y > second.y && second.y > first.y)
            mouseClick(first)
            for (const [card, key] of [[second, Qt.Key_Return], [gone, Qt.Key_Space], [first, Qt.Key_Enter]]) {
                card.forceActiveFocus(Qt.TabFocusReason)
                keyClick(key)
            }
            compare(JSON.stringify(window.wanted), JSON.stringify([["t1", "e2"], ["c1"], ["t2", null], ["t1", "e2"]]))
        }

        function test_tabReachesEach() {
            const [first, second] = all()
            first.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Tab)
            verify(second.activeFocus)
        }
    }
}
