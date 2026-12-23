import QtQuick

// A row of a `SteadyList`: its `sourceComponent` is built when the list comes to it, and stays.
Loader {
    id: row
    required property int index
    required property SteadyList list

    width: list.width
    active: index >= list.first && index < list.last
    asynchronous: !list.atOnce
    visible: status === Loader.Ready
    onLoaded: {
        // For good, wherever the list goes from here.
        active = true
        list.rowBuilt()
    }
}
