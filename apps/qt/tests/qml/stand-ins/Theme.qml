pragma Singleton
import QtQuick

// The app's Theme without the app: its sizes at no zoom, and plain colours.
QtObject {
    readonly property bool dark: true
    readonly property var c: ({})
    readonly property color page: "#111"
    readonly property color panel: "#161616"
    readonly property color card: "#1a1a1a"
    readonly property color raise: "#222"
    readonly property color pop: "#222"
    readonly property color chip: "#2a2a2a"
    readonly property color codeBg: "#101010"
    readonly property color t1: "#eee"
    readonly property color t2: "#bbb"
    readonly property color t3: "#888"
    readonly property color t4: "#666"
    readonly property color ok: "#4c4"
    readonly property color live: "#b8f"
    readonly property color synString: "#9ce"
    readonly property color l1: "#333"
    readonly property color l2: "#3a3a3a"
    readonly property color l3: "#444"
    readonly property color l4: "#555"
    readonly property color accent: "#48f"
    readonly property color accentInk: "#6af"
    readonly property color accentFill: "#36e"
    readonly property color warn: "#fb4"
    readonly property color warnBase: "#fa0"
    readonly property color bad: "#f66"
    readonly property color badBase: "#f44"
    readonly property string sans: "sans-serif"
    readonly property string mono: "monospace"
    readonly property real rem: 1
    readonly property int small: 12
    readonly property int body: 13
    readonly property int title: 15
    readonly property real control: 12.8
    readonly property int tipDelay: 500
    readonly property int pointers: PointerDevice.AllDevices & ~PointerDevice.TouchScreen
    readonly property var style: ({ text: 14, proseSize: 14 })
    readonly property QtObject nowhere: QtObject { function contains(point: point): bool { return false } }
    function tight(n, mono) { return 0 }
    function leading(n) { return Math.round(n * 1.4) }
    function px(n) { return n }
    readonly property int boxRadius: 8
    function radius(r) { return r }
    function faded(a, p) { return Qt.alpha(a, p) }
    function alpha(a, p) { return Qt.alpha(a, p) }
    function over(fill, line) { return line }
}
