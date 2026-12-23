import QtQuick

// A tooltip's surface, as the web's (`components/ui/tooltip.tsx`): the text's colour, 6 px corners, and an arrow at what
// it is about.
Item {
    id: face
    required property var tip
    readonly property Item about: tip !== null ? tip.parent : null
    readonly property bool beside: about !== null && about["tipSide"] === "left"
    Rectangle { anchors.fill: parent; radius: Theme.radius(6); color: Theme.t1 }
    Rectangle {
        visible: face.about !== null
        width: 10
        height: 10
        radius: 2
        rotation: 45
        color: Theme.t1
        // Its middle 2 px inside the edge it points from; beside a wide thing or at the window's edge, still at its middle.
        x: face.about === null ? 0 : face.beside ? face.width - 7
            : Math.max(4, Math.min(face.width - 14, face.about.width / 2 - face.tip.x - 5))
        y: face.about === null ? 0 : face.beside ? face.about.height / 2 - face.tip.y - 5
            : face.tip.y >= 0 ? -3 : face.height - 7
    }
}
