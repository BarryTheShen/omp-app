import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "working.mjs" as W

// A request that failed (#9), as the web's `FailureRow`: one strip with what omp said (past 280 characters clamped to
// four lines, with Show all of it), and what to do about it. Retry and Switch model are offered on the chat's last word
// only. When the app continues the chat by itself after a usage limit, the strip says when, Retry becomes Continue now,
// and Don't continue leaves the chat stopped. Copy error copies omp's words.
Rectangle {
    id: strip
    property string error: ""
    property bool latest: false
    /** When the app continues the chat by itself (epoch ms); null when it will not. */
    property var continuesAt: null
    signal retry()
    signal dontContinue()
    signal switchModel()
    implicitHeight: column.implicitHeight + 24
    radius: Theme.radius(8)
    color: Qt.rgba(Theme.badBase.r, Theme.badBase.g, Theme.badBase.b, 0.06)
    border.color: Qt.rgba(Theme.badBase.r, Theme.badBase.g, Theme.badBase.b, 0.35)
    Accessible.role: Accessible.AlertMessage
    Accessible.name: "The request failed: " + error

    readonly property bool lengthy: error.length > 280
    readonly property bool continuing: latest && continuesAt !== null && continuesAt !== undefined
    property bool whole: false
    property string copied: ""

    function clock(ms) { return new Date(ms).toLocaleTimeString(Qt.locale(), Locale.ShortFormat) }
    function weekday(ms) { return new Date(ms).toLocaleDateString(Qt.locale(), "ddd") }

    // The clipboard, through a text field of its own (Qt Quick has no clipboard type).
    TextEdit { id: clipboard; visible: false }

    ColumnLayout {
        id: column
        x: 12
        y: 12
        width: strip.width - 24
        spacing: 8
        Label {
            text: "The request failed"
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            font.weight: 500
        }
        TextEdit {
            Layout.fillWidth: true
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.Wrap
            textFormat: TextEdit.PlainText
            text: strip.error
            color: Theme.t1
            font.pixelSize: Theme.px(13)
            selectionColor: Theme.accentFill
            clip: true
            Layout.maximumHeight: strip.lengthy && !strip.whole ? 4 * (font.pixelSize * 1.45) : -1
        }
        Label {
            visible: strip.lengthy
            text: strip.whole ? "Show less" : "Show all of it"
            color: Theme.accent
            font.pixelSize: Theme.px(12)
            TapHandler { onTapped: strip.whole = !strip.whole }
            HoverHandler { cursorShape: Qt.PointingHandCursor }
        }
        RowLayout {
            visible: strip.continuing
            spacing: 6
            Icon { shape: "clock"; size: 14; color: Theme.t2 }
            Label {
                Layout.fillWidth: true
                text: strip.continuing
                    ? "Continues by itself at " + W.continueTime(strip.continuesAt, Date.now(), strip.clock, strip.weekday)
                      + ", after the usage limit resets."
                    : ""
                color: Theme.t2
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            StripButton {
                visible: strip.latest
                shape: "rotate-ccw"
                text: strip.continuing ? "Continue now" : "Retry"
                strong: true
                onClicked: strip.retry()
            }
            StripButton {
                visible: strip.continuing
                text: "Don't continue"
                onClicked: strip.dontContinue()
            }
            StripButton {
                text: strip.copied === "copied" ? "Copied" : "Copy error"
                onClicked: {
                    clipboard.text = strip.error
                    clipboard.selectAll()
                    clipboard.copy()
                    clipboard.text = ""
                    strip.copied = "copied"
                }
            }
            StripButton {
                visible: strip.latest
                text: "Switch model"
                onClicked: strip.switchModel()
            }
        }
    }

    // The strip's buttons (the web's `sm` secondary and ghost buttons).
    component StripButton: Button {
        id: stripButton
        property bool strong: false
        /** An icon before the text (`Icon.qml`). */
        property string shape: ""
        implicitHeight: 28
        // A click leaves the keys with the message box; Tab still reaches it.
        focusPolicy: Qt.TabFocus
        leftPadding: 10
        rightPadding: 10
        Accessible.name: text
        contentItem: Row {
            spacing: 6
            readonly property color ink: stripButton.strong || stripButton.hovered ? Theme.t1 : Theme.t2
            Icon { anchors.verticalCenter: parent.verticalCenter; visible: stripButton.shape !== ""; shape: stripButton.shape; size: 14; color: parent.ink }
            Label {
                anchors.verticalCenter: parent.verticalCenter
                text: stripButton.text
                color: parent.ink
                font.pixelSize: Theme.px(12)
                font.weight: 500
            }
        }
        background: Rectangle {
            radius: Theme.radius(6)
            color: stripButton.strong ? (stripButton.hovered ? Theme.l2 : Theme.l1) : stripButton.hovered ? Theme.l1 : "transparent"
        }
    }
}
