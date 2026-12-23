import QtQuick

// A Repeater over `items` whose drawn parts stay as the items change (`KeyedRows`): a button under the pointer is not made
// again between its press and its release. A part reads its item as `JSON.parse(json)`.
Repeater {
    id: repeater
    property var items: []
    /** Names an item: its `id`, unless told otherwise. */
    property var keyOf: (item) => item.id
    readonly property KeyedRows rows: KeyedRows { items: repeater.items; keyOf: repeater.keyOf }
    model: rows.model
}
