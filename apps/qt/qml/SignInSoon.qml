import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// Over the message box: the sign-in the chat's model needs ends within days, and can be made again now, with nothing
// stopped (the web's `SignInSoonStrip.tsx`).
Rectangle {
    id: strip
    /** `SignIns.soon`, or null. */
    property var soon: null
    /** What signs in again (`SignBack.qml`). */
    required property var back
    readonly property string name: soon === null ? "" : soon.name
    readonly property bool signing: back.signing !== "" && back.signing === name
    readonly property string problem: back.problemOf === name ? back.problem : ""
    objectName: "sign-in-soon"
    implicitHeight: box.implicitHeight + 16
    radius: Theme.radius(8)
    color: Theme.faded(Theme.warnBase, 0.06)
    border.color: Theme.faded(Theme.warnBase, 0.35)
    Accessible.role: Accessible.Grouping
    Accessible.name: name + "'s sign-in"
    Connections {
        target: strip.back
        function onDone(name) { if (strip.soon !== null && name === strip.name) SignIns.done(strip.soon) }
    }
    GridLayout {
        id: box
        x: 12
        y: 8
        width: parent.width - 20
        columns: width < 224 + buttons.implicitWidth + 12 ? 1 : 2
        columnSpacing: 12
        rowSpacing: 8
        Label {
            readonly property string ends: strip.soon === null ? "" : strip.name + "'s sign-in ends " + strip.soon.left + "."
            Layout.fillWidth: true
            text: "<span style='color:" + Theme.t1 + ";font-weight:500'>" + ends.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</span> Its chats stop then."
            textFormat: Text.RichText
            color: Theme.t2
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
            Accessible.name: ends + " Its chats stop then."
        }
        Row {
            id: buttons
            spacing: 4
            AppButton {
                size: "sm"
                enabled: !strip.signing
                text: strip.signing ? "Signing in…" : "Sign in again"
                onClicked: strip.back.signIn(strip.name, false)
            }
            AppButton {
                size: "sm"
                variant: "ghost"
                words: Theme.t2
                text: "Later"
                onClicked: SignIns.later(strip.soon)
            }
        }
        Label {
            visible: strip.problem !== ""
            Layout.fillWidth: true
            Layout.columnSpan: box.columns
            text: strip.problem
            color: Theme.bad
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }
    }
}
