import QtQuick

// A search engine's standing as a dot (`search.mjs` `standingOf`): ready, only when picked, or neither; none for a step
// of the search order that is no engine.
Rectangle {
    property string standing: ""
    implicitWidth: 8
    implicitHeight: 8
    radius: 4
    color: standing === "ready" ? Theme.okBase : standing === "picked" ? Theme.warnBase : standing === "" ? Theme.l2 : Theme.t3
}
