import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "signin.mjs" as SignIn

// A sign-in's page in the app's own browser, on the server's computer, live in the window (the web's `SignInHere` and
// `useSignInHere`): the page the provider ends on is there too, so nothing is copied back. The page opens with the dialog
// and closes with it; one it opens itself (a provider's pop-up) shows while it is there. One for the window: a question
// that goes while its page is on its way still has it closed.
Popup {
    id: here
    required property var session
    property string name: ""
    property string url: ""
    /** The sign-in's page and those that were open before it, by id. */
    property string mine: ""
    property var before: []
    property var page: null
    property string problem: ""
    property int opening: 0

    function show(url, provider) {
        close()
        name = provider
        here.url = url
        problem = ""
        page = null
        const one = ++opening
        const wrong = (words) => { if (one === opening) problem = words }
        const go = (status) => {
            if (one !== opening) return
            before = status.app.tabs.map((tab) => tab.id)
            calls.call("A0.browser", "open", { url: url }, (tab) => {
                if (one !== opening) return shut(tab.id)
                mine = tab.id
                session.followBrowser("sign-in", true)
                read()
            }, wrong)
        }
        calls.fresh("A0.browser", "status", {}, (status) => {
            if (status.app.running) go(status)
            else calls.call("A0.browser", "start", {}, go, wrong)
        }, wrong)
        open()
    }
    function shut(id) { calls.call("A0.browser", "close", { id: id }, () => {}, () => {}) }
    function read() {
        const one = opening
        calls.fresh("A0.browser", "status", {}, (status) => {
            if (one !== opening || mine === "") return
            page = SignIn.shownPage(status.app, mine, before)
            if (page === null) { session.unwatchBrowserTab(); return }
            session.watchBrowserTab(page.id)
            // A pop-up closed: Chrome does not say which page is in front then, and one behind draws nothing.
            if (status.app.front === null) calls.call("A0.browser", "show", { id: page.id }, () => {}, () => {})
        }, () => {})
    }
    onClosed: {
        opening += 1
        if (mine === "") return
        session.unwatchBrowserTab()
        session.followBrowser("sign-in", false)
        shut(mine)
        mine = ""
        page = null
    }
    PortCalls { id: calls }
    Connections {
        target: here.session
        enabled: here.mine !== ""
        function onBrowserChanged() { here.read() }
        function onStateChanged() {
            if (here.session.state !== "connected") return
            here.session.unwatchBrowserTab()
            here.session.followBrowser("sign-in", true)
            here.read()
        }
    }

    modal: true
    focus: true
    parent: Overlay.overlay
    anchors.centerIn: Overlay.overlay
    width: Math.min(768, (parent ? parent.width : 800) - 32)
    height: Math.min(736, (parent ? parent.height : 800) - 16)
    padding: 16
    background: PopSurface {}
    Overlay.modal: Scrim {}
    contentItem: Item {
        Accessible.role: Accessible.Dialog
        Accessible.name: heading.text
        ColumnLayout {
            anchors.fill: parent
            spacing: 12
            ColumnLayout {
                Layout.fillWidth: true
                Layout.rightMargin: 24
                spacing: 4
                DialogTitle { id: heading; Layout.fillWidth: true; text: "Sign in to " + here.name }
                Label {
                    Layout.fillWidth: true
                    text: SignIn.SIGN_IN_HERE.live
                    color: Theme.t3
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
                RowLayout {
                    visible: site.text !== ""
                    Layout.fillWidth: true
                    spacing: 4
                    Icon { shape: "lock"; size: 12; color: Theme.t2 }
                    Label {
                        id: site
                        Layout.fillWidth: true
                        text: here.page === null ? "" : SignIn.siteOf(here.page.url)
                        textFormat: Text.PlainText
                        color: Theme.t2
                        font.pixelSize: Theme.small
                        elide: Text.ElideRight
                    }
                }
            }
            Label {
                visible: here.problem !== ""
                Layout.fillWidth: true
                text: here.problem
                textFormat: Text.PlainText
                color: Theme.bad
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
                Accessible.role: Accessible.AlertMessage
            }
            Rectangle {
                Layout.fillWidth: true
                Layout.fillHeight: true
                radius: Theme.radius(10)
                color: "transparent"
                border.color: Theme.l2
                Label {
                    x: 17
                    y: 17
                    visible: here.page === null
                    text: here.problem === "" ? "Opening the page…" : "The page did not open."
                    color: Theme.t2
                    font.pixelSize: Theme.body
                }
                LiveView {
                    visible: here.page !== null
                    anchors.fill: parent
                    anchors.margins: 1
                    session: here.session
                    page: here.page === null ? "" : here.page.id
                    title: here.page === null ? "" : here.page.title
                    onFailed: (words) => here.problem = words
                }
            }
        }
        AppButton {
            anchors.top: parent.top
            anchors.right: parent.right
            anchors.margins: -8
            implicitWidth: 28
            variant: "ghost"
            size: "sm"
            shape: "x"
            Accessible.name: "Close"
            onClicked: here.close()
        }
    }
}
