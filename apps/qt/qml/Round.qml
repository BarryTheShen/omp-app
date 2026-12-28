import QtQuick
import app.omp.desktop
import "roundlink.mjs" as Link
import "threads.mjs" as T
import "vendor/round.mjs" as R

// The questions that wait on the person, one at a time in a window over the app, as the web's (`RoundDialog.tsx` with
// `QuestionRound.tsx`): every chat's, or one chat's. The rules and what goes to the server when are the web's own
// (`vendor/round.mjs`); here is what they run on, which stays while the window itself comes and goes (`RoundDialog.qml`):
// what waits, the answers on their way, and what was written and not sent (`Boxes`, where the thread's own card has it).
Item {
    id: round
    visible: false
    required property var session
    /** The folder a file link opens in when its chat's is not known. */
    property string folder: ""
    /** Somebody can see the window: once nobody does, what is held goes at once. */
    property bool inSight: true
    /** Why a link did not open: the window says it. */
    signal said(string text)
    /** The file opened over the round is to be put away. */
    signal fileLeft()

    property bool opened: false
    /** Only this chat's questions; "": every chat's. */
    property string chat: ""
    /** What it asks: "answer", what the person can answer, or "toDo", what they have to do themselves. */
    property string asks: "answer"
    /** The web's `RoundRun`, and where it is; null until its questions are read. */
    property var run: null
    property var now: null
    /** The thread open in the question's place; "" for none. */
    property string thread: ""
    readonly property alias bench: shared
    /** Where a file opened from the round shows (`FileViewer`); null while it is closed. */
    readonly property Item filePlace: dialog.item === null ? null : dialog.item.filePlace

    /** omp's own questions that stop a chat (`A0.questions.list`), kept as they are now; null until read. */
    property var stops: null
    readonly property PortCalls calls: PortCalls {}
    function readStops() {
        calls.call("A0.questions", "list", {}, (listed) => round.stops = listed, () => {})
    }
    Connections {
        target: round.session
        function onWaitingChanged() { round.readStops() }
        function onAnswerPosted(id, problem, args) { round.answered(id, problem, JSON.parse(args)) }
    }

    Bench {
        id: shared
        session: round.session
        place: "round"
        live: round.opened
        folder: round.folder
        onOpenThread: (id) => round.openThread(id)
        onBack: round.closeThread()
        onSaid: (text) => round.said(text)
        onPosted: (id, thread) => { if (round.thread === id) round.openThread(thread) }
    }
    // Read as soon as something waits: the round opens with its first question there.
    WaitingQuestions {
        id: waiting
        bench: shared
        calls: round.calls
        live: round.opened || Object.keys(shared.types ?? {}).length > 0
    }
    /** What waits, in the round's order; null until all of it is there. */
    readonly property var items: {
        if (!opened || stops === null || !waiting.whole) return null
        const place = (asked) => ({ thread: asked.thread, ask: asked.ask, question: asked.question.id })
        const typeOf = (asked) => T.typeOf(shared.types, place(asked))
        // An answer that is on its way since an earlier round, or an earlier run of the app, is not asked for again.
        const going = session.answersGoing.split(" ")
        const asked = waiting.questions.filter((each) => typeOf(each) !== null && !going.includes(each.thread + ":" + each.ask + ":" + each.question.id))
        const all = R.itemsOf(stops.chats, asked, typeOf, Date.now(), (where) => T.clockOf(shared.clocks, where))
        const here = chat === "" ? all : Link.waitingIn(chat, all, shared.shares)
        return asks === "toDo" ? here.toDo : here.answer
    }
    onItemsChanged: hear()
    function hear() { if (run !== null && items !== null) run.heard(items) }
    /** How many things are left that the person has to do themselves. */
    readonly property int toDo: {
        if (!opened || asks === "toDo" || waiting.questions === null) return 0
        return waiting.questions.filter((each) => T.typeOf(shared.types, { thread: each.thread, ask: each.ask, question: each.question.id }) === "do"
            && (chat === "" || T.isOf({ id: each.thread, owner: each.chat }, chat, shared.shares))).length
    }

    function open(ofChat, what) {
        if (opened) return
        chat = ofChat
        begin(what)
        opened = true
        hear()
    }
    function begin(what) {
        asks = what
        thread = ""
        const mine = new R.RoundRun(client, (words) => lost.say(words))
        run = mine
        now = mine.getSnapshot()
        mine.subscribe(() => { if (round.run === mine) round.now = mine.getSnapshot() })
    }
    /** From its end on to what the person has to do themselves. */
    function goOn() {
        run.close()
        begin("toDo")
        hear()
    }
    /** What is held goes, and what is written is kept. */
    function close() {
        if (!opened) return
        run.close()
        if (thread !== "") shared.show("")
        thread = ""
        fileLeft()
        opened = false
        run = null
        for (const key of Object.keys(shown)) Boxes.leave(key)
        shown = ({})
    }
    // Before the window goes: later nothing is sent or kept any more.
    Connections {
        target: round.Window.window
        function onClosing() { round.close() }
    }
    onInSightChanged: {
        if (run === null || thread !== "") return
        if (inSight) run.lookBack()
        else run.lookAway()
    }

    // —— Threads, in the question's place ——
    function openThread(id) {
        if (thread === "") run.lookAway()
        thread = id
        shared.show(id)
    }
    /** The thread the question on the screen is asked in, at the question. */
    function openAsking(asked) {
        shared.askWanted = { thread: asked.thread, ask: asked.ask }
        openThread(asked.thread)
    }
    function closeThread() {
        thread = ""
        shared.show("")
        run.lookBack()
    }

    // —— What the web's rules ask of the app ——
    readonly property var client: Link.clientOf({
        call: (port, method, args, then, fail) => port === Link.WorkThreadsPort && method !== "waiting"
            ? shared.call(method, args, then, fail)
            : round.calls.fresh(port, method, args, then, fail),
        post: (method, args, then, fail) => {
            round.posts[round.session.post(method, JSON.stringify(args))] = { then: then, fail: fail }
        },
        keep: (key, change) => round.keep(key, change),
        look: (key, hear) => round.look(key, hear),
        before: (key, text) => Boxes.putBefore(key, text),
        message: (thread, text) => {
            round.wrote["reply:" + thread] = true
            round.session.post("message", JSON.stringify({ id: thread, text: text }))
        },
    })
    /** The reply boxes of the threads that got the words of a question which no longer waited. */
    readonly property var wrote: ({})
    Component.onCompleted: {
        Link.runOn(Later)
        readStops()
    }
    /** What this run of the app sent, by its post's id. */
    readonly property var posts: ({})
    function answered(id, problem, args) {
        const post = posts[id]
        delete posts[id]
        if (post !== undefined) {
            if (problem === "") post.then(null)
            else post.fail(problem)
            return
        }
        // Sent before the app was closed: nothing waits for it any more, but what is kept of it.
        if (args.answer === undefined) return
        const key = "answers:" + args.id + ":" + args.ask
        const drafts = (held) => T.keptAnswers(held === "" ? null : JSON.parse(held))
        const written = (kept) => kept === null || Object.keys(kept).length === 0 ? "" : JSON.stringify(kept)
        if (problem === "") return keep(key, (held) => held === "" ? "" : written(T.withoutAnswers(drafts(held), [args.questionId])))
        const back = () => {
            const own = {}
            own[args.questionId] = args.answer
            round.keep(key, (held) => written(Object.assign({}, drafts(held), own)))
            lost.say("An answer did not go through: " + problem.replace(/\.$/, "") + ". Its question still waits for you.")
        }
        calls.fresh("A0.threads", "waiting", {}, (now) => {
            if (now.questions.some((each) => each.thread === args.id && each.ask === args.ask && each.question.id === args.questionId)) back()
        }, back)
    }

    /** The kept answers looked at in this round, each with who still waits to hear the server's copy. */
    property var shown: ({})
    function show(key) {
        if (shown[key] !== undefined) return
        Boxes.show(key)
        shown[key] = []
    }
    /** Changes what the box `key` keeps. */
    function keep(key, change) {
        if (opened) show(key)
        else if (!(Boxes.places[key] > 0)) Boxes.hold(key, session.keptBox(key))
        Boxes.keep(key, change(Boxes.text(key)))
    }
    /** `hear` gets what the box `key` keeps: this computer's copy now, the server's once that is there. */
    function look(key, hear) {
        show(key)
        shown[key].push(hear)
        hear(Boxes.text(key))
    }
    Connections {
        target: Boxes
        function onChanged(key, before, next) {
            const late = round.shown[key] ?? []
            if (late.length > 0) round.shown[key] = []
            for (const hear of late) hear(next)
        }
        /** Said here: the thread's box, which says it too, may never be opened. */
        function onCameBack(from, text, problem) {
            if (round.wrote[from] !== true) return
            delete round.wrote[from]
            lost.say("What you wrote to a question that is no longer asked did not go through. It is in its thread's reply box.")
        }
    }

    Loader {
        id: dialog
        /** By another name: inside the window `round` is its own. */
        readonly property Item host: round
        active: round.opened
        sourceComponent: RoundDialog { round: dialog.host }
        onLoaded: item.open()
    }
    AppAlert {
        id: lost
        title: "Not sent"
        single: true
        function say(what) {
            words = what
            open()
        }
    }
}
