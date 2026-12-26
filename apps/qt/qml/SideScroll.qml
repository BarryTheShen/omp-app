import QtQuick

// Declared in a Flickable wider than its place (code, a table): the wheel turned sideways over it, or with Shift, moves
// it. The list round it takes the wheel first and hands that turn over (`SmoothScroll.sideways`).
Item {
    id: side
    property Flickable flickable: null
    Component.onCompleted: {
        let list = parent
        while (list !== null && !(list instanceof Flickable)) list = list.parent
        flickable = list
        Motion.sides.push(side)
    }
    Component.onDestruction: {
        const at = Motion.sides.indexOf(side)
        if (at !== -1) Motion.sides.splice(at, 1)
    }
}
