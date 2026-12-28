import QtQuick
import QtQuick.Controls
import QtTest

// `AskCard`: what is picked and typed stays through Esc, a new reading of the same request and the next question, and the
// keyboard answers it all.
Item {
    id: window
    width: 600
    height: 900

    property var request: ({ id: "", method: "", params: {}, title: "" })
    property var sent: []

    TextField { id: box; width: 200 }
    AskCard {
        id: card
        y: 40
        width: 600
        maxHeight: 800
        request: window.request
        onAnswered: (answer) => window.sent = window.sent.concat([answer])
    }

    TestCase {
        name: "AskCard"
        when: windowShown

        readonly property var colour: ({ id: "a", header: "Colour", question: "Which colour?", options: [{ label: "Red", preview: "a **red** one" }, { label: "Blue" }] })
        readonly property var sizes: ({ id: "b", header: "Sizes", question: "Which sizes?", multi: true, options: [{ label: "S" }, { label: "M" }] })
        readonly property var more: ({ id: "c", header: "More", question: "Anything else?", options: [{ label: "No" }, { label: "Yes" }] })

        function ask(id, questions, timeout) {
            window.request = { id: id, method: "ui.ask", title: "", params: { questions: questions, timeout: timeout } }
            // Laid out, as it is before a person can press in it.
            tryVerify(() => row(0) === null || row(0).height > 0)
        }
        function find(name) { return findChild(card, name) }
        function row(at) { return find("answer " + at) }
        function button(text) {
            const look = (item) => {
                for (const child of item.children) {
                    if (child.text === text && child.click !== undefined && child.visible) return child
                    const found = look(child)
                    if (found) return found
                }
                return null
            }
            return look(card)
        }

        function init() {
            window.request = { id: "", method: "", params: {}, title: "" }
            window.sent = []
            wait(0)
        }

        QtObject {
            id: disk
            property string text: ""
            function keptAnswers() { return text }
            function keepAnswers(answers) { text = answers }
        }
        function test_anAnswerHalfGivenIsThereWhenTheCardComesBack() {
            card.chat = "chat-1"
            card.store = disk
            ask("1", [colour, sizes])
            mouseClick(row(1))
            mouseClick(button("Next"))
            tryVerify(() => row(0).label === "S")
            mouseClick(row("other"))
            keyClick(Qt.Key_X)
            compare(find("typed answer").text, "x")
            // Another chat's question in its place, then this one again.
            ask("2", [more])
            ask("1", [colour, sizes])
            tryVerify(() => find("typed answer") !== null && find("typed answer").text === "x")
            // One line may be a key: it is not written, what was picked is.
            verify(disk.text.indexOf("Blue") !== -1)
            compare(disk.text.indexOf("\"x\""), -1)
            // The same number for another question is not this one.
            ask("2", [more])
            ask("1", [more])
            tryVerify(() => row(0).label === "No")
            card.chat = ""
            card.store = null
        }

        function test_escInOtherKeepsTheAnswers() {
            ask("1", [colour, sizes, more])
            mouseClick(row(1))
            keyClick(Qt.Key_Return)
            tryVerify(() => row(0).label === "S" && row(0).activeFocus)
            keyClick(Qt.Key_Space)
            keyClick(Qt.Key_Return)
            compare(row(0).label, "No")
            mouseClick(row("other"))
            verify(find("typed answer").activeFocus)
            keyClick(Qt.Key_X)
            keyClick(Qt.Key_Escape)
            verify(!find("typed answer").visible)
            verify(row("other").activeFocus)
            compare(window.sent.length, 0)
            keyClick(Qt.Key_N)
            verify(find("answer note").activeFocus)
            keyClick(Qt.Key_Escape)
            compare(window.sent.length, 0)
            keyClick(Qt.Key_Tab)
            compare(find("review 0").text, "Blue")
            compare(find("review 1").text, "S")
            compare(find("review 2").text, "Unanswered")
            keyClick(Qt.Key_Escape)
            compare(window.sent, [{ cancelled: true }])
        }

        function test_aClickOnAnOptionKeepsYourOwnWords() {
            ask("1", [colour])
            mouseClick(row("other"))
            verify(find("typed answer").activeFocus)
            keyClick(Qt.Key_X)
            mouseClick(row(0))
            verify(!find("typed answer").visible)
            mouseClick(row("other"))
            compare(find("typed answer").text, "x")
            keyClick(Qt.Key_Return)
            compare(window.sent, [{ answers: [{ id: "a", selectedOptions: [], customInput: "x" }] }])
        }

        function test_aClickOnlyMarksAnAnswer() {
            ask("1", [colour, more])
            mouseClick(row(0))
            mouseClick(row(1))
            verify(row(1).on && !row(0).on)
            compare(row(1).label, "Blue")
            mouseClick(button("Next"))
            tryVerify(() => row(1).label === "Yes" && row(1).height > 0)
            mouseClick(row(1))
            verify(row(1).on)
            mouseClick(button("Next"))
            compare(find("review 0").text, "Blue")
            compare(find("review 1").text, "Yes")
            compare(window.sent, [])
        }

        function test_oneOfAFewIsMarkedAndSent() {
            const pick = (id) => {
                window.request = { id: id, method: "ui.select", title: "", params: { title: "Which colour?", options: ["Red", "Blue", "Red"], optionDetails: [{}, { description: "Like the sky" }, {}] } }
                tryVerify(() => find("option 0") !== null && find("option 0").height > 0)
            }
            pick("1")
            verify(!button("Send").enabled)
            // Two read alike: each is its own mark.
            mouseClick(find("option 2"))
            verify(find("option 2").on && !find("option 0").on)
            mouseClick(find("option 1"))
            compare(window.sent, [])
            mouseClick(button("Send"))
            compare(window.sent, [{ value: "Blue" }])
            pick("2")
            find("option 0").forceActiveFocus()
            keyClick(Qt.Key_Return)
            compare(window.sent.length, 1)
            keyClick(Qt.Key_Down)
            verify(find("option 1").on)
            keyClick(Qt.Key_Return)
            compare(window.sent.length, 2)
            pick("3")
            mouseClick(find("option 0"))
            mouseClick(button("Cancel"))
            compare(window.sent[2], { cancelled: true })
        }

        function test_theKeyboardAnswersAll() {
            ask("1", [colour, sizes])
            row(0).forceActiveFocus()
            keyClick(Qt.Key_Down)
            verify(row(1).activeFocus && row(1).on)
            keyClick(Qt.Key_N)
            keyClick(Qt.Key_Y)
            keyClick(Qt.Key_Return)
            verify(row(1).activeFocus)
            keyClick(Qt.Key_Return)
            compare(row(0).label, "S")
            keyClick(Qt.Key_Down)
            verify(row(1).activeFocus && !row(1).on)
            keyClick(Qt.Key_Space)
            verify(row(1).on)
            keyClick(Qt.Key_Backtab)
            verify(row(1).on)
            compare(row(1).label, "Blue")
            keyClick(Qt.Key_Tab)
            keyClick(Qt.Key_Tab)
            compare(find("review 0").text, "Blue · note: y")
            keyClick(Qt.Key_Enter)
            compare(window.sent, [{ answers: [{ id: "a", selectedOptions: ["Blue"], note: "y" }, { id: "b", selectedOptions: ["M"] }] }])
        }

        function test_aLoneQuestionWithoutAnAnswerIsNotSentByEnter() {
            ask("1", [colour])
            row("other").forceActiveFocus()
            keyClick(Qt.Key_Return)
            verify(find("typed answer").activeFocus)
            keyClick(Qt.Key_Return)
            compare(window.sent, [])
        }

        function test_thePreviewFollowsTheHighlight() {
            ask("1", [colour])
            compare(find("preview").words, "a **red** one")
            row(1).forceActiveFocus()
            verify(!find("preview").visible)
        }

        // Read again with the same id, it keeps its answers and the keyboard; with another, it starts anew.
        function test_eachRequestHasItsOwnAnswers() {
            ask("1", [colour])
            mouseClick(row(1))
            ask("1", [colour])
            verify(row(1).on && row(1).activeFocus)
            ask("2", [Object.assign({}, more, { options: more.options })])
            tryCompare(row(1), "label", "Yes")
            verify(!row(1).on)
        }

        function test_theCountdownStartsAnewForEachQuestion() {
            ask("1", [colour], 60000)
            compare(card.secondsLeft, 60)
            tryCompare(card, "secondsLeft", 58, 4000)
            ask("2", [more], 30000)
            compare(card.secondsLeft, 30)
            ask("3", [more])
            compare(card.secondsLeft, -1)
        }

        // The words being typed in the message box go on there.
        function test_aTextQuestionLeavesTheKeyboardAlone() {
            box.forceActiveFocus()
            window.request = { id: "1", method: "ui.input", title: "Name?", params: { title: "Name?" } }
            wait(0)
            verify(box.activeFocus)
            window.request = { id: "2", method: "ui.editor", title: "Text?", params: { title: "Text?" } }
            wait(0)
            verify(box.activeFocus)
        }

        // The dashboard gives the server's own request, whose title is in its params.
        function test_theTitleOfARawRequest() {
            window.request = { id: "1", method: "ui.confirm", params: { title: "Delete it?", message: "" } }
            compare(card.title, "Delete it?")
        }

        function test_aClickOnAFormsOptionKeepsYourOwnWords() {
            const option = (label) => ({ label: [{ text: label }], checked: false, disabled: false })
            const field = { kind: "choice", question: "Which database?", label: [{ text: "Which database?" }], multi: false, select: false, required: true, other: true, options: [option("SQLite"), option("Postgres")] }
            window.request = { id: "1", method: "ui.form", title: "", params: { sections: [{ title: [], blocks: [{ kind: "field", index: 0 }] }], fields: [field] } }
            tryVerify(() => find("field 0 other") !== null && find("field 0 other").height > 0)
            // Its rows find their places with the next picture.
            waitForRendering(card)
            const words = find("field 0 other text")
            mouseClick(find("field 0 other"))
            verify(words.visible)
            mouseClick(words)
            keyClick(Qt.Key_X)
            mouseClick(find("field 0 option 1"))
            verify(!words.visible)
            mouseClick(find("field 0 other"))
            compare(words.text, "x")
            button("Submit").click()
            compare(window.sent, [{ fields: [{ checked: [], other: "x" }] }])
        }

        function test_aFormsCardsAndChecks() {
            const field = { kind: "text", question: "Workers", type: "number", multiline: false, label: [{ text: "Workers" }], value: "many", placeholder: "", required: true, min: 1, rows: 1 }
            window.request = { id: "1", method: "ui.form", title: "", params: {
                sections: [{ title: [], blocks: [{ kind: "field", index: 0 }, { kind: "mermaid", source: "graph TD" }] }],
                fields: [field],
                cards: [{ name: "x", question: "Keep it?", blocks: [], yes: "Keep", no: "Drop" }, { name: "y", question: "And this?", blocks: [], yes: "Yes", no: "No" }],
            } }
            wait(0)
            mouseClick(find("card 0 yes"))
            mouseClick(find("card 1 no"))
            mouseClick(find("card 1 no"))
            button("Submit").click()
            compare(window.sent, [])
            const number = find("field 0")
            verify(number.activeFocus)
            number.selectAll()
            keyClick(Qt.Key_3)
            keyClick(Qt.Key_Return)
            compare(window.sent, [{ fields: [{ text: "3" }], cards: [true, null] }])
        }
    }
}
