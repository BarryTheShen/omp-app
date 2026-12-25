import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "signin.mjs" as SignIn

// A sign-in's page, wherever its question is answered, the chat or Settings (the web's `SignInPage`). One that ends on the
// server's own computer opens there first, in the app's own browser (`SignInHere`). The other way, or the only one where
// the server has no such browser: opened in this computer's browser, or its address copied, with what to bring back from
// it and the box that goes in (this item's own children).
ColumnLayout {
    id: way
    /** `{url, name}`. */
    required property var link
    property string instructions: ""
    /** Cancel beside Sign in here, where nothing else on the card cancels it. */
    property bool cancels: false
    default property alias box: boxes.data
    signal cancelled()
    readonly property bool bringsBack: SignIn.endsOnServer(link.url) && !SignIn.besideServer(session.server)
    /** Whether the server has a browser of its own; null while it has not said. */
    property var has: null
    readonly property bool here: bringsBack && has !== false
    property bool other: false
    readonly property var href: SignIn.signInHref(link.url)
    spacing: 8
    PortCalls { id: calls }
    Component.onCompleted: {
        if (bringsBack) calls.fresh("A0.browser", "status", {}, (status) => way.has = status.app.available, () => way.has = false)
    }
    // The page shown goes with the question it answers.
    property var shownBy: null
    Component.onDestruction: if (shownBy !== null && shownBy.url === way.link.url) shownBy.close()

    RowLayout {
        visible: way.here
        spacing: 8
        AppButton {
            size: "sm"
            shape: "log-in"
            text: SignIn.SIGN_IN_HERE.button
            onClicked: {
                way.shownBy = way.Window.window.signInHere
                way.shownBy.show(way.link.url, SignIn.signInWord(way.link.name))
            }
        }
        AppButton {
            visible: way.cancels && !way.other
            size: "sm"
            variant: "secondary"
            text: "Cancel"
            onClicked: way.cancelled()
        }
    }
    Label {
        visible: way.here
        Layout.fillWidth: true
        text: SignIn.SIGN_IN_HERE.words
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    AppButton {
        visible: way.here
        Layout.leftMargin: -8
        size: "sm"
        variant: "ghost"
        words: Theme.t2
        shape: "chevron-right"
        shapeTurn: way.other ? 90 : 0
        text: SignIn.SIGN_IN_HERE.other
        Accessible.checkable: true
        Accessible.checked: way.other
        onClicked: way.other = !way.other
    }
    Repeater {
        model: way.bringsBack && (!way.here || way.other) ? SignIn.COPY_BACK_STEPS : []
        delegate: RowLayout {
            id: step
            required property string modelData
            required property int index
            Layout.fillWidth: true
            Layout.topMargin: index === 0 ? 0 : -8
            spacing: 0
            Label { Layout.preferredWidth: 20; Layout.alignment: Qt.AlignTop; text: (step.index + 1) + "."; color: Theme.t2; font.pixelSize: Theme.body }
            Label { Layout.fillWidth: true; text: step.modelData; color: Theme.t2; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
        }
    }
    Label {
        visible: !way.bringsBack && way.instructions !== ""
        Layout.fillWidth: true
        text: way.instructions
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        visible: way.href === null && (!way.here || way.other)
        Layout.fillWidth: true
        text: way.link.name + "'s sign-in address is not a web page the app opens: " + way.link.url
        textFormat: Text.PlainText
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.WrapAnywhere
    }
    RowLayout {
        visible: !way.here || way.other
        spacing: 8
        AppButton {
            visible: way.href !== null
            size: "sm"
            shape: "external-link"
            text: "Open the sign-in page"
            onClicked: Qt.openUrlExternally(way.href)
        }
        AppButton {
            size: "sm"
            variant: "outline"
            shape: copied.running ? "check" : "copy"
            text: copied.running ? "Copied" : "Copy link"
            onClicked: {
                address.text = way.link.url
                address.selectAll()
                address.copy()
                copied.restart()
            }
            Timer { id: copied; interval: 2000 }
            TextEdit { id: address; visible: false }
        }
    }
    ColumnLayout {
        id: boxes
        visible: children.length > 0 && (!way.here || way.other)
        Layout.fillWidth: true
        spacing: 8
    }
}
