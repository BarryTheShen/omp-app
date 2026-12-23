import QtQuick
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
    /** The view over them, when it scrolls: at its top it stays there as rows come in above. */
    property var view: null
    readonly property ListModel model: ListModel {}
    property var held: []

    onItemsChanged: take()
    Component.onCompleted: take()
    function take() {
        const next = Keyed.named(items, keyOf)
        const steps = Keyed.steps(held, next)
        held = next
        const top = view !== null && view.atYBeginning
        let moved = false
        for (const step of steps) {
            moved = moved || step.kind !== "set"
            if (step.kind === "remove") model.remove(step.at, 1)
            else if (step.kind === "insert") model.insert(step.at, step.row)
            else if (step.kind === "move") model.move(step.from, step.to, 1)
            else model.setProperty(step.at, "json", step.json)
        }
        if (top && moved) view.positionViewAtBeginning()
    }
}
