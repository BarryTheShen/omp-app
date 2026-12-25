import QtQuick
import "threads.mjs" as T

// The kinds a thread can be, the one it is checked. Whoever has one makes it with its first opening, as a chat row's menu:
// one in every row was made with the row, and with its kinds out of order when the list came in parts.
AppMenu {
    id: kinds
    required property string kind
    required property QtObject bench
    signal picked(string kind)
    least: 144
    AppMenuTitle { text: "Kind" }
    Repeater {
        model: T.SORTED_KINDS
        AppMenuItem {
            required property string modelData
            text: T.kindLabel(modelData)
            shape: kinds.bench.kindIcon(modelData)
            shapeSize: 14
            checkable: true
            checked: kinds.kind === modelData
            onTriggered: {
                // The press ticks it by itself; refused, the tick has to go back.
                checked = Qt.binding(() => kinds.kind === modelData)
                if (modelData !== kinds.kind) kinds.picked(modelData)
            }
        }
    }
}
