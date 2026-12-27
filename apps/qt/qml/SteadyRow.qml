import QtQuick
import app.omp.desktop

// A row of a `SteadyList`: its `sourceComponent` is built when the list comes to it, and stays.
Loader {
    id: row
    required property int index
    required property SteadyList list
    readonly property bool goesInParts: true // its end, by `TakeDown` (cpp/pace.cpp)
    /** It is built and has something to show: what is built says so with a `shows` of its own, and takes no room until then. */
    readonly property bool shows: status === Loader.Ready && (item.shows ?? true)

    width: list.width - 2 * list.sides
    active: index >= list.first && index < list.last
    asynchronous: true
    visible: shows
    onLoaded: {
        // For good, wherever the list goes from here.
        active = true
        Pace.settle(row)
        list.rowBuilt()
    }
}
