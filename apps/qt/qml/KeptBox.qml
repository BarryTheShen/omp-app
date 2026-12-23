import QtQuick

// One of Workbench's boxes while it shows (`Boxes.qml`): `opened` with the text it holds as it comes up, `taken` when what
// it holds came from elsewhere since (typed, sent or cleared on another device). No key, nothing kept.
Item {
    id: kept
    property string key: ""
    property string shownKey: ""
    signal opened(string text)
    signal taken(string before, string next)
    visible: false
    onKeyChanged: move()
    Component.onCompleted: move()
    Component.onDestruction: if (shownKey !== "") Boxes.leave(shownKey)
    function move() {
        if (key === shownKey) return
        if (shownKey !== "") Boxes.leave(shownKey)
        shownKey = key
        if (key === "") return
        Boxes.show(key)
        opened(Boxes.text(key))
    }
    Connections {
        target: Boxes
        function onChanged(key, before, next) { if (key === kept.shownKey) kept.taken(before, next) }
    }
}
