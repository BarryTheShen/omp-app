import QtQuick

// A Repeater over `places` places whose drawn parts stay as more are added, or as the last ones go. With a number or a
// list as its model, a Repeater makes every part again whenever that changes: a streaming reply was made anew with each of
// its updates, its tables and code too, and a running step with each call, which held the window still for 0.2 to 1.7 s
// beside a chat that works (the owner's desktop app, 2026-12-22). A part finds its own by `index`.
Repeater {
    id: repeater
    property int places: 0
    model: ListModel { id: rows }
    onPlacesChanged: fit()
    Component.onCompleted: fit()
    function fit() {
        if (rows.count > places) rows.remove(places, rows.count - places)
        while (rows.count < places) rows.append({ place: rows.count })
    }
}
