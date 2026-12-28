import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/authority.mjs" as Q

// Settings → App → What needs your yes, as the web's `YourYesSection.tsx`: what chats and agents ask you about first
// (`A0.yourYes`), one a line. A server that keeps no such list has none to show.
ColumnLayout {
    id: section
    objectName: "your-yes"
    /**
     * Holds the server's list as it was last read (`said`; null until then) and what is typed over it (`typed`; null while
     * nothing is), past this line's being scrolled away.
     */
    required property QtObject last
    readonly property bool there: session.serverCan.includes("host.your-yes")
    readonly property var list: last.said
    readonly property bool shows: there && list !== null
    readonly property string saved: list === null ? "" : list.lines.join("\n")
    readonly property string standard: list === null ? "" : list.standard.join("\n")
    readonly property string text: last.typed ?? saved
    readonly property var lines: Q.linesFrom(text)
    property bool saving: false
    property string problem: ""
    readonly property PortCalls calls: PortCalls {}
    function read() {
        if (there) calls.call("A0.yourYes", "read", {}, (answer) => section.last.said = answer, () => {})
    }
    function save() {
        problem = Q.listProblem(lines) ?? ""
        if (problem !== "") return
        saving = true
        const sent = last.typed
        calls.call("A0.yourYes", "save", { lines: lines }, (answer) => {
            section.saving = false
            section.last.said = answer
            // Typed on since: that is not saved yet.
            if (section.last.typed === sent) section.last.typed = null
        }, (words) => {
            section.saving = false
            section.problem = "Not saved: " + words
        })
    }
    // The page may be open before the app is connected.
    onThereChanged: read()
    Connections { target: session; function onYourYesChanged() { section.read() } }

    spacing: 0
    WaitProbe { name: "settings: what needs your yes"; screen: "settings"; waiting: section.saving }
    Label {
        Layout.topMargin: 24
        text: Q.YOUR_YES.title
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 12
        text: Q.YOUR_YES.about
        color: Theme.t1
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 2
        text: Q.YOUR_YES.detail
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Problem { Layout.fillWidth: true; Layout.topMargin: 8; text: section.list !== null && section.list.lost ? Q.YOUR_YES.lost : "" }
    AppArea {
        id: field
        Layout.fillWidth: true
        Layout.topMargin: 8
        Layout.minimumHeight: 4 * Theme.px(20) + 18
        Accessible.name: Q.YOUR_YES.field
        // What it holds is the section's: the list as it is saved now, until something is typed.
        readonly property string wanted: section.text
        onWantedChanged: if (text !== wanted) text = wanted
        Component.onCompleted: text = wanted
        onTextChanged: if (text !== section.text) section.last.typed = text === section.saved ? null : text
        // Tab goes on to Save: a line of the list has none.
        Keys.onTabPressed: nextItemInFocusChain().forceActiveFocus(Qt.TabFocusReason)
        Keys.onBacktabPressed: nextItemInFocusChain(false).forceActiveFocus(Qt.BacktabFocusReason)
    }
    Flow {
        Layout.fillWidth: true
        Layout.topMargin: 8
        spacing: 8
        AppButton {
            size: "sm"
            text: "Save"
            Accessible.name: Q.YOUR_YES.save
            enabled: section.list !== null && !section.saving && (section.lines.join("\n") !== section.saved || section.list.lost)
            onClicked: section.save()
        }
        AppButton {
            size: "sm"
            variant: "ghost"
            text: Q.YOUR_YES.standard
            enabled: section.list !== null && !section.saving && section.text !== section.standard
            onClicked: section.last.typed = section.standard
        }
    }
    Problem { Layout.fillWidth: true; Layout.topMargin: 8; text: section.problem }
    Rectangle { Layout.fillWidth: true; Layout.topMargin: 12; implicitHeight: 1; color: Theme.l1 }
}
