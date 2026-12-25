import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "working.mjs" as W
import "mdblocks.mjs" as Md

// A request that failed (#9), as the web's `FailureRow`: one strip with what omp said (past 280 characters clamped to
// four lines, with Show all of it), and what to do about it. Retry and Switch model are offered on the chat's last word
// only. When the app continues the chat by itself after a usage limit, the strip says when, Retry becomes Continue now,
// and Don't continue leaves the chat stopped. Copy error copies omp's words.
Item {
    id: strip
    property string error: ""
    property bool latest: false
    /** How often it failed, one try after the other. */
    property int tries: 1
    readonly property string title: "The request failed" + (tries > 1 ? " " + tries + " times" : "")
    /** When the app continues the chat by itself (epoch ms); null when it will not. */
    property var continuesAt: null
    signal retry()
    signal dontContinue()
    signal switchModel()
    /** As wide as its words and buttons ask, the words to 75 characters a line. */
    readonly property real wide: Math.min(width, 26 + Math.max(Math.min(75 * character.advanceWidth, Math.ceil(unwrapped.implicitWidth)), buttons.asked, waits.visible ? waits.implicitWidth : 0))
    implicitHeight: column.implicitHeight + 26
    TextMetrics { id: character; font.family: Theme.sans; font.pixelSize: Theme.body; text: "0" }
    Text { id: unwrapped; visible: false; text: strip.error; textFormat: Text.PlainText; font.family: Theme.sans; font.pixelSize: Theme.body }
    Rectangle {
        width: strip.wide
        height: strip.height
        radius: Theme.radius(8)
        color: Theme.faded(Theme.badBase, 0.06)
        border.color: Theme.faded(Theme.badBase, 0.35)
    }
    Accessible.role: Accessible.AlertMessage
    Accessible.name: title + ": " + error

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
        x: 13
        y: 13
        width: strip.wide - 26
        spacing: 8
        Label {
            text: strip.title
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            font.weight: 500
        }
        TextEdit {
            id: said
            readonly property int leading: Math.round(font.pixelSize * 1.6)
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(strip.lengthy && !strip.whole ? 4 : lineCount, lineCount) * leading
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.Wrap
            // As HTML for its lines' height, which a text area has no other way to set.
            textFormat: TextEdit.RichText
            text: '<p style="margin:0; white-space:pre-wrap; line-height:' + leading + 'px;">' + Md.plainHtml(strip.error) + "</p>"
            font.family: Theme.sans
            color: Theme.t1
            font.pixelSize: Theme.body
            selectionColor: Theme.accentFill
            clip: true
        }
        AppButton {
            visible: strip.lengthy
            variant: "link"
            size: "xs"
            text: strip.whole ? "Show less" : "Show all of it"
            onClicked: strip.whole = !strip.whole
        }
        RowLayout {
            id: waits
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
            id: buttons
            /** The buttons in one line. */
            readonly property real asked: children.reduce((all, each) => each.visible ? all + each.implicitWidth + 8 : all, -8)
            Layout.fillWidth: true
            spacing: 8
            StripButton {
                visible: strip.latest
                shape: "rotate-ccw"
                text: strip.continuing ? "Continue now" : "Retry"
                variant: "secondary"
                onClicked: strip.retry()
            }
            StripButton {
                visible: strip.continuing
                text: "Don't continue"
                onClicked: strip.dontContinue()
            }
            StripButton {
                shape: "copy"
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
                shape: "replace"
                text: "Switch model"
                onClicked: strip.switchModel()
            }
        }
    }

    // The strip's buttons (the web's `sm` secondary and ghost buttons). A click leaves the keys with the message box; Tab
    // still reaches them.
    component StripButton: AppButton {
        size: "sm"
        variant: "ghost"
        words: Theme.t2
        focusPolicy: Qt.TabFocus
    }
}
