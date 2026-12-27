import QtQuick
import "agents.mjs" as A
import "pressed.mjs" as Pressed

// One agent's page as the server has it (`page`, the contracts' `AgentPage`), read again at each change of the agent or its
// jobs, with what was pressed on it at once (the web's `useAgentPage`). It lives as long as its window: what was changed goes
// on once its page was left.
Item {
    id: state
    visible: false
    required property var session
    /** Whose page; "" for none. */
    property string agent: ""
    /** Its page is in front: only then it is read again at each change. */
    property bool shown: false
    /** The ids of the agents there are; null while the server has not said. */
    property var ids: null
    /** The page as it was read last; from this computer's own copy until the server has said it. */
    property var read: null
    /** Why the last reading failed. */
    property string problem: ""
    /** The agent is not there any more. */
    readonly property bool gone: problem !== "" && ids !== null && !ids.includes(agent)
    readonly property var page: read === null ? null : changes.reduce((page, one) =>
        one.agent === page.agent.id ? A.withFields(page, { agent: one.how(page.agent) }) : page, read)
    /** What is on its way: `{agent, how, done, failed}` each, `how` an agent with the change in it. */
    property var changes: []
    /** The pages as the server said them last, by their agents. */
    property var newest: ({})
    property int asked: 0
    property int taken: 0
    /** The jobs the server made of those given here, by the giving. */
    property var made: ({})
    readonly property var givenNow: page === null ? []
        : A.onItsWay(Pressed.pressesOf(session.presses, "jobs given"), agent, page.jobs, made)
    readonly property var stoppingNow: Pressed.pressesOf(session.presses, "jobs stopped").map((press) => press.on)
    /** The agents whose deletion was pressed, as `{id, over}`: out of the list from the press on, until it is out of the server's. */
    property var going: []
    /** What is typed in the agents' forms, by their names: a form is as it was left when its page is back. */
    property var typed: ({})
    readonly property PortCalls calls: PortCalls {}

    /** What a form was left with; null: it was not open. */
    function typedIn(form) { return typed[form] ?? null }
    function keepTyped(form, words) {
        if (words === null) delete typed[form]
        else typed[form] = words
    }

    onAgentChanged: show()
    onIdsChanged: settle()
    function settle() {
        const left = going.filter((one) => !one.over || ids === null || ids.includes(one.id))
        if (left.length !== going.length) going = left
    }
    onShownChanged: look()
    Component.onCompleted: show()
    function show() {
        problem = ""
        const kept = agent === "" || newest[agent] !== undefined ? ""
            : session.keptAnswer("A0.agents", "read", JSON.stringify({ id: agent }), false)
        read = newest[agent] ?? (kept === "" ? null : JSON.parse(kept))
        look()
    }
    function look() {
        if (agent === "" || !shown) return
        const id = agent
        const mine = asked += 1
        calls.fresh("A0.agents", "read", { id: id }, (page) => {
            // An answer that a later question's overtook is older than what is shown.
            if (mine < state.taken) return
            state.taken = mine
            state.take(page)
        }, (words) => { if (id === state.agent) state.problem = words })
    }
    /** Takes a page as the server says it. */
    function take(page) {
        const id = page.agent.id
        if (newest[id] !== undefined && page.revision < newest[id].revision) return
        newest[id] = page
        if (id !== agent) return
        read = page
        problem = ""
    }
    Connections {
        target: state.session
        function onAgentChanged(id) { if (id === "" || id === state.agent) state.look() }
        // A job that an earlier run of the app had given has gone.
        function onPortAnswered(tag, failed, answer) { if (tag === "given before" && !failed) state.given(JSON.parse(answer)) }
        function onServerChanged() {
            state.newest = {}
            state.changes = []
            state.going = []
            state.typed = {}
            state.show()
        }
    }

    /**
     * Changes the agent, at once here: `how` gives it with the change. The changes go one after another, each on the page the
     * one before it left; where another device changed the agent meanwhile, the same once more on what is there now. `done`,
     * or `failed` with the reason.
     */
    function change(how, failed, done, whose = agent) {
        changes = changes.concat([{ agent: whose, how: how, done: done, failed: failed }])
        if (changes.length === 1) next()
    }
    function next() {
        const one = changes[0]
        if (one === undefined) return
        const refused = (words) => state.over(one, null, words)
        const look = (then) => calls.fresh("A0.agents", "read", { id: one.agent }, then, refused)
        const save = (from, failed) => calls.call("A0.agents", "save", { agent: one.how(from.agent), revision: from.revision },
            (page) => state.over(one, page, ""), failed)
        const first = (before) => save(before, (words) =>
            look((now) => now.revision === before.revision ? refused(words) : save(now, refused)))
        const before = newest[one.agent]
        if (before === undefined) look(first)
        else first(before)
    }
    function over(one, page, words) {
        // The page has the change before the press lets go of it.
        if (page !== null) take(page)
        changes = changes.filter((each) => each !== one)
        if (page === null) one.failed(words)
        else if (one.done) one.done()
        next()
    }

    /** The server has a job that was given here. */
    function given(answer) {
        const own = {}
        own[answer.call] = answer.job
        made = Object.assign({}, made, own)
        if (answer.page !== null) take(answer.page)
    }
    /** Gives the agent a job; one refused is back in its box (`Boxes`). */
    function give(text, images) {
        const tag = calls.ask(given, () => {})
        if (tag !== "") session.giveJob(tag, agent, text, JSON.stringify(images))
    }
    function stop(job, failed) {
        calls.press({ kind: "jobs stopped", on: job, makes: {}, steps: [["A0.agents", "stopJob", { job: job }]],
                      read: ["A0.agents", "read", { id: agent }] },
            (page) => { if (page !== null) state.take(page) }, failed)
    }
    function remove(id, done, failed) {
        const one = { id: id, over: false }
        going = going.concat([one])
        const gone = () => {
            done()
            one.over = true
            state.settle()
        }
        calls.call("A0.agents", "remove", { id: id }, gone, (words) => {
            // Deleted on another device meanwhile, it is as good.
            if (state.ids !== null && !state.ids.includes(id)) return gone()
            state.going = state.going.filter((each) => each !== one)
            failed(words)
        })
    }
    /** Makes an agent; `done` with its id. */
    function make(name, brief, done, failed) {
        const agent = A.newAgent(name, brief, ids ?? [], Date.now())
        calls.call("A0.agents", "save", { agent: agent, revision: null }, (page) => {
            state.take(page)
            done(agent.id)
        }, failed)
    }
}
