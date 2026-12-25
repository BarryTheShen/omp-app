import QtQuick

// An agent's or a job's mark, as a chat's (the web's `Mark` in `standing/AgentRows.tsx`): a dot for one that asks or works; a
// clock for jobs that wait, a switch for one turned off; "" for nothing.
Item {
    id: mark
    property string kind: ""
    readonly property string shape: ({ waiting: "clock", off: "power", done: "check", failed: "x", stopped: "circle-stop" })[kind] ?? ""
    implicitWidth: 6
    implicitHeight: 12
    Icon {
        anchors.centerIn: parent
        visible: mark.shape !== ""
        shape: mark.shape
        size: 12
        color: mark.kind === "failed" ? Theme.bad : Theme.t3
    }
    Rectangle {
        anchors.centerIn: parent
        visible: mark.kind === "asks" || mark.kind === "working"
        width: 6
        height: 6
        radius: 3
        color: mark.kind === "asks" ? Theme.warnBase : Theme.live
    }
}
