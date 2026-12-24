import QtQuick
import app.omp.desktop

// A row of a `SteadyList`: its `sourceComponent` is built when the list comes to it, and stays.
Loader {
    id: row
    required property int index
    required property SteadyList list
    readonly property bool goesInParts: true // its end, by `TakeDown` (cpp/pace.cpp)

    width: list.width - 2 * list.sides
    active: index >= list.first && index < list.last
    asynchronous: true
    visible: status === Loader.Ready
    onLoaded: {
        // For good, wherever the list goes from here.
        active = true
        Pace.settle(row)
        list.rowBuilt()
    }
}
