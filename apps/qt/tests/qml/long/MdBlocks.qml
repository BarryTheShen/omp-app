import QtQuick

// A part of a text that draws nothing and counts how often it was given its blocks.
Item {
    property var blocks: []
    property var of: null
    property int times: 0
    onBlocksChanged: times++
    implicitHeight: 10
}
