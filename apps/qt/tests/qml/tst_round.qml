import QtQuick
import QtQuick.Controls
import QtTest

// The questions that wait, one at a time (`Round.qml`), with the web's own rules on Qt's engine: what a click, a key, Next
// and the way back do, what goes to the server and when, and what comes of an answer sent before the app was closed.
Item {
    id: window
    width: 900
    height: 760

    QtObject {
        id: server
        property string state: "connected"
        property string server: "here"
        property string threads: ""
        property string threadIds: ""
        property string threadEtas: ""
        property string threadShares: ""
        property string questionTypes: ""
        property string questionClocks: ""
        property string thread: ""
        property string dashboardThread: ""
        property string roundThread: ""
        property string answersGoing: ""
        property string asks: "[]"
        property string plan: ""
        property string proposal: ""
        property var serverCan: ["host.question-types"]
        property var calls: []
        property var posts: []
        property int made: 0
        /** What became of the post `at`; `why` "" when the server has it. */
        function ended(post, why) { answerPosted(post.id, why, JSON.stringify(post.args)) }
        property var shownThreads: []
        /** What the ports answer, by name. */
        property var says: ({})
        signal threadsAnswered(string tag, string result)
        signal threadsFailed(string tag, string words)
        signal waitingChanged()
        signal posted(string id, string thread, int ms)
        signal answerPosted(string id, string problem, string args)
        signal portAnswered(string tag, bool failed, string answer)
        function threadsCall(tag, method, args) { calls = calls.concat([{ tag: tag, name: method, args: JSON.parse(args) }]) }
        function showThread(place, id) { shownThreads = shownThreads.concat([place + ":" + id]) }
        function keptAnswer() { return "" }
        function keptBox(key) { return Boxes.text(key) }
        function noteActivity() {}
        function portCall(tag, port, method, args) {
            const name = port + "." + method
            calls = calls.concat([{ tag: tag, name: name, args: JSON.parse(args) }])
            if (says[name] !== undefined) Qt.callLater(() => server.portAnswered(tag, false, JSON.stringify(says[name])))
        }
        function post(method, args) {
            made += 1
            posts = posts.concat([{ id: "post-" + made, method: method, args: JSON.parse(args) }])
            return "post-" + made
        }
    }
    Round { id: round; session: server }

    TestCase {
        name: "Round"
        when: windowShown

        function asked(id, more, own) {
            return Object.assign({ thread: "t-" + id, title: "Thread " + id, chat: "chat-a", chatTitle: "A chat", ask: "e2", askedAt: 1,
                question: Object.assign({ id: id, question: "Which " + id + "?", options: [{ label: "Left", description: "The one there" }, { label: "Right" }], multi: false }, own) }, more)
        }
        /** The server has these questions; a type of its own by `type`. */
        function waits(questions, stops) {
            const types = {}
            for (const each of questions) types[each.thread] = Object.assign(types[each.thread] ?? {}, { ["e2/" + each.question.id]: each.type ?? "decide" })
            server.says = {
                "A0.threads.waiting": { questions: questions.map((each) => { const plain = Object.assign({}, each); delete plain.type; return plain }) },
                "A0.questions.list": { chats: stops ?? [] },
            }
            server.waitingChanged()
            server.questionTypes = JSON.stringify(types)
        }
        function all(from, test, found) {
            found = found ?? []
            for (const child of from.children) {
                if (!child.visible) continue
                if (test(child)) found.push(child)
                all(child, test, found)
            }
            return found
        }
        readonly property var overlay: window.Overlay.overlay
        function named(name) { return all(overlay, (one) => one.objectName === name)[0] ?? null }
        function button(text) { return all(overlay, (one) => one.text === text && one.click !== undefined)[0] ?? null }
        function says(text) { return all(overlay, (one) => one.text === text).length > 0 }
        /** A question that just came takes no press for a moment. */
        function pressed(item) { wait(320); mouseClick(item) }
        /** A button once it is there, by its words. */
        function press(text) {
            tryVerify(() => button(text) !== null, 2000, text)
            pressed(button(text))
        }
        function writes() { return named("round-field") !== null && named("round-field").activeFocus }
        function choice(label) { return all(overlay, (one) => one.objectName === "round-choice" && one.label === label)[0] ?? null }
        function opens(first, chat, asks) {
            round.open(chat ?? "", asks ?? "answer")
            tryVerify(() => says(first), 2000, first)
        }

        property int inits: 0
        function init() {
            inits += 1
            // What the test before had is read again, as nothing.
            waits([])
            server.calls = []
            server.questionTypes = JSON.stringify({ "t-none": { ["e2/" + inits]: "decide" } })
            tryVerify(() => server.calls.some((one) => one.name === "A0.threads.waiting"))
            wait(20)
            server.questionTypes = ""
            server.calls = []
            server.posts = []
            server.shownThreads = []
            server.answersGoing = ""
            server.threadShares = ""
            server.questionClocks = ""
            Boxes.texts = {}
            Boxes.places = {}
        }
        function cleanup() {
            round.close()
            tryVerify(() => named("round-place") === null)
            // The server has all of it, so the next round asks them again.
            for (const post of server.posts) server.ended(post, "")
            for (const call of server.calls) server.threadsAnswered(call.tag, "null")
            server.questionTypes = ""
            wait(0)
        }

        function test_aClickMarksNextGivesAndItGoesAfterItCanBeTakenBack() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            compare(named("round-place").text, "1 of 2")
            verify(says("A chat · Thread a"))
            verify(!button("Next").enabled)
            const place = button("Next").mapToItem(null, 0, 0)
            pressed(choice("Left"))
            mouseClick(choice("Right"))
            verify(choice("Right").on && !choice("Left").on)
            compare(button("Next").mapToItem(null, 0, 0), place)
            wait(300)
            verify(says("Which a?"))
            mouseClick(button("Next"))
            tryVerify(() => says("Which b?"))
            compare(named("round-place").text, "2 of 2")
            compare(named("round-held").text, "Right")
            compare(server.posts.length, 0)
            press("Take back")
            tryVerify(() => says("Which a?"))
            compare(named("round-place").text, "1 of 2")
            verify(choice("Right").on)
            // By its key, and by Skip after it: what is held goes once the person goes on.
            wait(320)
            keyClick(Qt.Key_1)
            verify(choice("Left").on && !choice("Right").on)
            keyClick(Qt.Key_Return)
            tryVerify(() => says("Which b?"))
            press("Skip")
            tryVerify(() => says("All done"))
            compare(server.posts[0].method, "answer")
            compare(JSON.stringify(server.posts[0].args), JSON.stringify({ id: "t-a", ask: "e2", questionId: "a", answer: { picked: ["Left"], skipped: false } }))
            tryVerify(() => server.posts.length === 2, 6000)
            compare(server.posts[1].args.answer.skipped, true)
            // Enter on Done.
            keyClick(Qt.Key_Return)
            tryVerify(() => !round.opened)
        }

        function test_theSecondPressOfADoubleOneIsForNothing() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            wait(320)
            keyClick(Qt.Key_1)
            keyClick(Qt.Key_Return)
            tryVerify(() => says("Which b?"))
            keyClick(Qt.Key_1)
            keyClick(Qt.Key_Return)
            verify(!choice("Left").on)
            wait(250)
            verify(says("Which b?"))
        }

        function test_markedAndLeftItIsNotSent() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            pressed(choice("Left"))
            verify(choice("Left").on)
            keyClick(Qt.Key_Escape)
            tryVerify(() => !round.opened)
            compare(server.posts.length, 0)
        }

        function test_enterIsForTheAnswerThatIsMarked() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            wait(320)
            // The keys on an answer: Enter marks it, and then gives it.
            choice("Left").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Return)
            verify(choice("Left").on && says("Which a?"))
            // By its number another one is marked: Enter is for that one, not for the one with the keys.
            keyClick(Qt.Key_2)
            verify(choice("Right").on)
            keyClick(Qt.Key_Return)
            tryVerify(() => says("Which b?"))
            compare(named("round-held").text, "Right")
        }

        function test_severalArePickedAndEnterGivesThem() {
            waits([asked("a", {}, { multi: true })])
            opens("Which a?")
            verify(!button("Send").enabled)
            wait(320)
            keyClick(Qt.Key_1)
            keyClick(Qt.Key_2)
            tryVerify(() => choice("Left").on && choice("Right").on)
            keyClick(Qt.Key_Return)
            tryVerify(() => says("All done"))
            compare(named("round-held").text, "Left, Right")
        }

        function test_wordsAreWrittenAndKeptWhenItIsLeft() {
            waits([asked("a", {}, { options: [] }), asked("b")])
            opens("Which a?")
            const field = named("round-field")
            tryVerify(() => field.activeFocus)
            compare(field.placeholderText, "Write your answer…")
            for (const letter of "Up") keyClick(letter)
            // Esc: out of the field first, then the round closes.
            keyClick(Qt.Key_Escape)
            verify(round.opened)
            verify(!field.activeFocus)
            keyClick(Qt.Key_Escape)
            tryVerify(() => !round.opened)
            compare(server.posts.length, 0)
            compare(JSON.parse(Boxes.text("answers:t-a:e2")).a.typed, "Up")
            // It is there again, and Enter gives it.
            opens("Which a?")
            tryVerify(() => named("round-field").text === "Up")
            tryVerify(() => named("round-field").activeFocus)
            wait(320)
            keyClick(Qt.Key_Return)
            tryVerify(() => says("Which b?"))
            round.close()
            compare(server.posts[0].args.answer.typed, "Up")
            // The server has it: nothing is kept of it.
            server.ended(server.posts[0], "")
            tryVerify(() => Boxes.text("answers:t-a:e2") === "")
        }

        function test_otherOpensItsFieldAndANoteGoesWithAChoice() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            pressed(choice("Other…"))
            tryVerify(() => writes())
            for (const letter of "Up") keyClick(letter)
            // An answer marked by mistake takes the words' place; they are there again.
            mouseClick(choice("Left"))
            compare(named("round-field"), null)
            mouseClick(choice("Other…"))
            tryVerify(() => writes() && named("round-field").text === "Up")
            mouseClick(choice("Left"))
            press("Add a note")
            tryVerify(() => writes())
            compare(named("round-field").text, "")
            compare(named("round-field").placeholderText, "A note with your answer…")
            for (const letter of "Now") keyClick(letter)
            keyClick(Qt.Key_Return)
            tryVerify(() => says("Which b?"))
            round.close()
            compare(JSON.stringify(server.posts[0].args.answer), JSON.stringify({ picked: ["Left"], note: "Now", skipped: false }))
        }

        function test_putAwayUntilATimeAndToTheEnd() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            press("At the end")
            tryVerify(() => says("Which b?"))
            press("Remind me")
            tryVerify(() => says("Ask me again"))
            const row = all(overlay, (one) => one.text === "In a week" && one.highlighted !== undefined)[0]
            const until = row.modelData.until
            mouseClick(row)
            tryVerify(() => says("Which a?"))
            verify(named("round-held").text.startsWith("Back on "))
            // The last one has no end to go to.
            compare(button("At the end"), null)
            round.close()
            compare(server.posts[0].method, "putAway")
            compare(server.posts[0].args.until, until)
        }

        function test_anotherDayHasItsOwnList() {
            waits([asked("a")])
            opens("Which a?")
            press("Remind me")
            const row = () => all(overlay, (one) => one.text === "Another day" && one.highlighted !== undefined)[0]
            tryVerify(() => row() !== undefined)
            mouseClick(row())
            const days = () => all(overlay, (one) => one.modelData !== undefined && one.modelData.until !== undefined && /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(one.text))
            tryVerify(() => days().length === 14, 2000)
            const until = days()[3].modelData.until
            mouseClick(days()[3])
            tryVerify(() => says("Nothing left for now"))
            round.close()
            compare(server.posts[0].args.until, until)
        }

        function test_refusedItIsBackAndSaysWhy() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            pressed(choice("Left"))
            mouseClick(button("Next"))
            tryVerify(() => says("Which b?"))
            tryVerify(() => server.posts.length === 1, 6000)
            server.ended(server.posts[0], "No room")
            tryVerify(() => says("Not sent: No room"))
            verify(says("Which a?"))
        }

        function test_refusedOnceItWasLeftItIsSaidAndKept() {
            waits([asked("a", {}, { options: [] })])
            opens("Which a?")
            tryVerify(writes)
            for (const letter of "Up") keyClick(letter)
            press("Send")
            tryVerify(() => says("All done"))
            round.close()
            server.ended(server.posts[0], "No room.")
            tryVerify(() => says("An answer did not go through: No room. Its question still waits for you."))
            compare(JSON.parse(Boxes.text("answers:t-a:e2")).a.typed, "Up")
            mouseClick(button("OK"))
            tryVerify(() => !says("Not sent"))
        }

        function test_whatAnEarlierRunSentIsForgottenOrBack() {
            waits([asked("a")])
            const args = { id: "t-a", ask: "e2", questionId: "a", answer: { picked: [], typed: "Up", skipped: false } }
            Boxes.texts = { "answers:t-a:e2": JSON.stringify({ a: args.answer, b: { picked: ["Left"], skipped: false } }) }
            server.answerPosted("earlier", "", JSON.stringify(args))
            compare(Object.keys(JSON.parse(Boxes.text("answers:t-a:e2"))).join(), "b")
            server.answerPosted("earlier", "it waited for a day", JSON.stringify(args))
            tryVerify(() => says("Not sent"))
            compare(JSON.parse(Boxes.text("answers:t-a:e2")).a.typed, "Up")
            mouseClick(button("OK"))
            tryVerify(() => !says("Not sent"))
            // It is on its way: not asked again.
            server.answersGoing = "t-a:e2:a"
            opens("Nothing left for now")
        }

        function test_oneThatEndsWhileItIsWrittenToStaysAndItsWordsGoToItsThread() {
            waits([asked("a", {}, { options: [] }), asked("b")])
            opens("Which a?")
            tryVerify(writes)
            for (const letter of "Up") keyClick(letter)
            // Its chat takes it back.
            waits([asked("b")])
            tryVerify(() => named("round-held").text === "No longer asked: your words go to its thread")
            verify(says("Which a?"))
            verify(writes())
            keyClick(Qt.Key_Exclam)
            press("Next")
            tryVerify(() => says("Which b?"))
            tryVerify(() => server.posts.length === 1, 6000)
            compare(server.posts[0].args.answer.typed, "Up!")
            server.ended(server.posts[0], "It no longer waits.")
            tryVerify(() => server.posts.length === 2)
            compare(server.posts[1].method, "message")
            compare(server.posts[1].args, { id: "t-a", text: "> Which a?\n\nUp!" })
            tryVerify(() => named("round-held").text === "No longer asked: your words went to its thread")
            compare(Boxes.text("answers:t-a:e2"), "")
            // A message that did not go is in the thread's box again, which nobody sees from here.
            Boxes.cameBack("reply:t-a", "", "Not sent")
            tryVerify(() => says("What you wrote to a question that is no longer asked did not go through. It is in its thread's reply box."))
            mouseClick(button("OK"))
            tryVerify(() => !says("Not sent"))
            Boxes.cameBack("reply:t-b", "", "Not sent")
            wait(20)
            verify(!says("Not sent"))
        }

        function test_leftItsWordsWaitInItsThreadsBox() {
            waits([asked("a", {}, { options: [] }), asked("b")])
            opens("Which a?")
            tryVerify(writes)
            for (const letter of "Up") keyClick(letter)
            waits([asked("b")])
            tryVerify(() => named("round-held").text === "No longer asked: your words go to its thread")
            Boxes.hold("reply:t-a", "Begun here")
            round.close()
            compare(server.posts.length, 0)
            compare(Boxes.text("reply:t-a"), "> Which a?\n\nUp\n\nBegun here")
            compare(Boxes.text("answers:t-a:e2"), "")
        }

        function test_whatWasWrittenElsewhereComesOnceTheServersCopyIsThere() {
            waits([asked("a", {}, { options: [] })])
            opens("Which a?")
            tryVerify(writes)
            compare(named("round-field").text, "")
            const kept = JSON.stringify({ a: { picked: [], typed: "From the phone", skipped: false } })
            Boxes.hold("answers:t-a:e2", kept)
            Boxes.changed("answers:t-a:e2", "", kept)
            tryVerify(() => named("round-field").text === "From the phone")
        }

        function test_answeredSomewhereElse() {
            waits([asked("a"), asked("b")])
            opens("Which a?")
            waits([asked("b")])
            tryVerify(() => says("Which b?"))
            compare(named("round-held").text, "Answered in another place")
        }

        function test_oneThatNeedsSomethingElse() {
            waits([asked("a"), asked("b", { type: "do" })])
            opens("Which a?")
            tryVerify(() => round.toDo === 1)
            // Another kind this round asks: at once, and it stays.
            press("Decide")
            tryVerify(() => says("What this needs of you"))
            mouseClick(all(overlay, (one) => one.text === "Tell" && one.checkable === true)[0])
            tryVerify(() => server.calls.some((one) => one.name === "setQuestionType"))
            const sent = server.calls.find((one) => one.name === "setQuestionType")
            compare(sent.args.type, "tell")
            server.threadsFailed(sent.tag, "It waits no more")
            tryVerify(() => says("Not changed: It waits no more"))
            // One it does not ask: the round goes on without it.
            tryVerify(() => !says("What this needs of you"))
            mouseClick(button("Decide"))
            tryVerify(() => says("What this needs of you"))
            mouseClick(all(overlay, (one) => one.text === "Do yourself" && one.checkable === true)[0])
            tryVerify(() => says("Nothing left for now"))
            compare(named("round-held").text, "Moved to Do yourself")
            // On to what only the person can do.
            mouseClick(button("1 thing to do yourself ›"))
            tryVerify(() => says("Which b?"))
        }

        function test_ompsOwnQuestion() {
            const stop = { threadId: "chat-b", title: "Another chat", folder: null, requests: [{ id: "q", method: "ui.confirm", params: { title: "Go on?", message: "All of it" } }] }
            waits([asked("a")], [stop])
            opens("Another chat waits for this")
            compare(named("round-place").text, "1 of 2")
            verify(says("Go on?"))
            mouseClick(button("Yes"))
            tryVerify(() => server.calls.some((one) => one.name === "A0.chatSession.answer"))
            const sent = server.calls.find((one) => one.name === "A0.chatSession.answer")
            compare(JSON.stringify(sent.args), JSON.stringify({ threadId: "chat-b", id: "q", answer: { confirmed: true } }))
            server.portAnswered(sent.tag, true, "No line")
            tryVerify(() => says("Not sent: No line"))
            mouseClick(button("Yes"))
            tryVerify(() => server.calls.filter((one) => one.name === "A0.chatSession.answer").length === 2)
            server.portAnswered(server.calls.filter((one) => one.name === "A0.chatSession.answer")[1].tag, false, "null")
            tryVerify(() => says("Which a?"))
        }

        function test_oneChatsAndWhatIsSharedWithIt() {
            server.threadShares = JSON.stringify({ "t-c": { with: ["chat-a"] } })
            waits([asked("a"), asked("b", { chat: "chat-b" }), asked("c", { chat: "chat-b" })])
            opens("Which a?", "chat-a")
            compare(named("round-place").text, "1 of 2")
            // Its own name goes without saying.
            verify(says("Thread a"))
        }

        function test_itsThreadOpensInItsPlace() {
            waits([asked("a")])
            opens("Which a?")
            mouseClick(named("round-from"))
            tryVerify(() => named("thread-view") !== null)
            compare(named("thread-view").backTo, "Questions")
            compare(round.bench.askWanted.ask, "e2")
            compare(server.shownThreads.join(), "round:t-a")
            keyClick(Qt.Key_Escape)
            tryVerify(() => named("thread-view") === null && says("Which a?"))
            keyClick(Qt.Key_Escape)
            tryVerify(() => !round.opened)
        }

        function test_theReasonIsCutAndOpened() {
            const lines = []
            for (let line = 1; line <= 40; line++) lines.push("Line " + line)
            waits([asked("a", {}, { context: lines.join("\n") })])
            opens("Which a?")
            const more = button("More")
            verify(more !== null)
            mouseClick(more)
            tryVerify(() => button("More") === null)
        }

        function test_goesAheadUntilItIsBegunWith() {
            waits([asked("a")])
            server.questionClocks = JSON.stringify({ "t-a": { "e2/a": { at: Date.now() + 3600000, pick: "Left", undo: "Say so." } } })
            opens("Which a?")
            verify(button("Wait for me") !== null)
            pressed(choice("Left"))
            tryVerify(() => server.calls.some((one) => one.name === "stopQuestionClock"))
        }

        function test_nothingWaits() {
            waits([])
            server.questionTypes = "{}"
            opens("Nothing left for now")
            keyClick(Qt.Key_Escape)
            tryVerify(() => !round.opened)
        }
    }
}
