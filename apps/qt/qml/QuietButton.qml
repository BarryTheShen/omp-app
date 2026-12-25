import QtQuick
import QtQuick.Controls

// A small button of an icon alone, quiet until pointed at (the web's ghost `icon-sm` in t3).
AppButton {
    id: button
    /** What it does, as it is read out and shown while pointed at. */
    property string tip: ""
    variant: "ghost"
    size: "sm"
    leftPadding: 6
    rightPadding: 6
    words: hovered ? Theme.t1 : Theme.t3
    Accessible.name: tip
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: tip
}
