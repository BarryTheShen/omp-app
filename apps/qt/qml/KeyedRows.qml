import QtQuick
import app.omp.desktop
import "keyed.mjs" as Keyed

// The rows of a list that changes while it is in use (its `model`): each is known by its key, so one that stays keeps its
// item on the screen with what that holds: an open menu, a name being typed, the press under way. With a JavaScript array
// as its model a list makes every row again at each change, and the menu of a chat closed by itself as another chat got a
// reply (found by the app's own tests, Dec 23). A row reads its item as `JSON.parse(json)`.
QtObject {
    id: rows
    /** What the list shows now. */
    property var items: []
    /** Names an item: `(item, index) => string`, the same for the same thing in the next list. */
    required property var keyOf
    /** The view over them, when it scrolls: at its top it stays there as rows come in above, and a list of new rows comes
     *  in a few at a time until the view is full. */
    property var view: null
    /** A list with fewer rows than this gets as many at once, however much its turn has made already: the window's first
     *  frame on a busy computer was without its chats, for the third of a second its other parts took. */
    property int atOnce: 0
    readonly property ListModel model: ListModel {}
    property var held: []
    property var next: []
    readonly property Timer more: Timer { interval: 1; onTriggered: rows.put() }

    onItemsChanged: take()
    Component.onCompleted: take()
    function take() {
        next = Keyed.named(items, keyOf)
        put()
    }
    function put() {
        let now = next
        if (view !== null && view.contentHeight <= view.height + view.cacheBuffer && Keyed.part(held, next, 0) !== next)
            now = Keyed.part(held, next, Pace.room(rows, 40) > 0 ? 6 : held.length < atOnce ? atOnce : 0)
        if (now.length < next.length) more.start()
        const steps = Keyed.steps(held, now)
        held = now
        const top = view !== null && view.atYBeginning
        let moved = false
        for (let at = 0; at < steps.length; at += 1) {
            const step = steps[at]
            moved = moved || step.kind !== "set"
            // Rows that go or come side by side do so together: each change of the model is worked out by the list anew.
            let run = 1
            const beside = (one) => one !== undefined && one.kind === step.kind && one.at === step.at + (step.kind === "insert" ? run : -run)
            if (step.kind === "remove") {
                while (beside(steps[at + run])) run += 1
                model.remove(step.at - run + 1, run)
                at += run - 1
            } else if (step.kind === "insert") {
                while (beside(steps[at + run])) run += 1
                model.insert(step.at, steps.slice(at, at + run).map((one) => one.row))
                at += run - 1
            }
            else if (step.kind === "move") model.move(step.from, step.to, 1)
            else model.setProperty(step.at, "json", step.json)
        }
        if (top && moved) view.positionViewAtBeginning()
        else if (moved && view !== null) {
            view.forceLayout()
            // As a search leaves fewer rows than fill it, Qt's list, scrolled down, goes to its top and at times makes none
            // of them: it stayed empty. Placed at the top it already stands at it does nothing, so it is moved first.
            if (now.length > 0 && view.contentHeight <= view.height && view.itemAtIndex(0) === null) {
                view.contentY += 1
                view.positionViewAtBeginning()
            }
        }
    }
}
