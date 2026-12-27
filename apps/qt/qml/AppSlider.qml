import QtQuick
import QtQuick.Controls

// A slider in the app's look: a line, filled up to the knob.
Slider {
    id: slider
    implicitHeight: 20
    padding: 0
    background: Rectangle {
        x: slider.leftPadding
        y: slider.topPadding + (slider.availableHeight - height) / 2
        implicitWidth: 72
        width: slider.availableWidth
        height: 4
        radius: 2
        color: Theme.l3
        Rectangle {
            width: slider.visualPosition * parent.width
            height: parent.height
            radius: 2
            color: Theme.accentInk
        }
    }
    handle: Rectangle {
        x: slider.leftPadding + slider.visualPosition * (slider.availableWidth - width)
        y: slider.topPadding + (slider.availableHeight - height) / 2
        implicitWidth: 14
        implicitHeight: 14
        radius: 7
        color: Theme.accentInk
        border.color: slider.visualFocus ? Theme.t1 : Theme.page
        border.width: 2
    }
}
