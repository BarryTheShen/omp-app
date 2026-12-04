import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "settings.mjs" as S

// Sign-in to omp's providers, at the top of Settings' Providers tab, as the web page's (`SignIn.tsx`,
// `SignInProgress.tsx`). omp signs in inside a chat, so this goes through the open chat (`session.hostRequest`): the
// providers signed in, each with its accounts and Sign out, a menu of those one can sign in to, and while a sign-in runs
// its page to open or copy, omp's question answered here (it is the chat's own question, shown there too), and Cancel.
ColumnLayout {
    id: signIn
    spacing: 4
    readonly property bool chatOpen: session.chatId !== ""
    property var providers: null
    property string problem: ""
    property string ended: ""
    // The provider being signed in to, while it runs.
    property var busy: null
    property string choice: ""
    // Counts the sign-ins and sign-outs, so each signed-in provider reads its accounts again after one.
    property int changes: 0
    readonly property var lists: S.signInLists(providers || [])
    readonly property var status: session.chatStatus === "" ? ({}) : JSON.parse(session.chatStatus)
    readonly property var page: status.signIn || null
    readonly property var question: S.signInQuestion(session.asks === "" ? [] : JSON.parse(session.asks))

    function read() {
        session.hostRequest("signin:list", "get_login_providers", "{}")
    }
    function changed() {
        changes += 1
        read()
    }
    function login(provider) {
        busy = provider
        problem = ""
        ended = ""
        session.hostRequest("signin:login", "login", JSON.stringify({ providerId: provider.id }))
    }
    Component.onCompleted: if (chatOpen) read()
    onChatOpenChanged: if (chatOpen) read()
    Connections {
        target: session
        function onHostAnswered(tag, failed, answer) {
            if (tag === "signin:list") {
                if (failed) {
                    if (signIn.providers === null) signIn.providers = []
                    signIn.problem = "omp could not list its providers: " + answer
                } else {
                    signIn.providers = JSON.parse(answer).providers
                }
            } else if (tag === "signin:login") {
                const provider = signIn.busy
                signIn.busy = null
                session.clearSignIn()
                if (provider === null) return
                if (failed) signIn.problem = "Could not sign in to " + provider.name + ": " + answer
                else if (JSON.parse(answer).cancelled === true) signIn.ended = "Sign-in to " + provider.name + " cancelled."
                else signIn.changed()
            } else if (tag === "signin:cancel" && failed) {
                signIn.problem = "Not cancelled: " + answer
            }
        }
    }

    Label {
        Layout.topMargin: 8
        text: "Sign-in"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        visible: !signIn.chatOpen
        Layout.fillWidth: true
        text: "Open a chat to sign in: omp signs in inside a chat."
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        visible: signIn.chatOpen && signIn.providers === null
        text: "Reading omp's providers…"
        color: Theme.t3
        font.pixelSize: Theme.body
    }
    Repeater {
        model: signIn.chatOpen ? signIn.lists.signedIn : []
        delegate: ProviderAccounts {
            required property var modelData
            Layout.fillWidth: true
            provider: modelData
            changes: signIn.changes
            canAdd: signIn.busy === null
            onAdd: signIn.login(modelData)
            onChanged: signIn.changed()
        }
    }
    Label {
        visible: signIn.chatOpen && signIn.providers !== null && signIn.lists.signedIn.length === 0
        text: "No provider is signed in."
        color: Theme.t3
        font.pixelSize: Theme.body
    }
    RowLayout {
        visible: signIn.chatOpen && signIn.lists.choices.length > 0
        Layout.topMargin: 6
        spacing: 8
        SettingRow.Picker {
            id: providerPick
            implicitWidth: 260
            enabled: signIn.busy === null
            model: signIn.lists.choices.map((provider) => provider.name + (provider.authenticated ? " · signed in" : ""))
            currentIndex: signIn.lists.choices.findIndex((provider) => provider.id === signIn.choice)
            displayText: currentIndex < 0 ? "Sign in to a provider" : currentText
            Accessible.name: "Provider to sign in to"
            onActivated: (index) => signIn.choice = signIn.lists.choices[index].id
        }
        SettingRow.Plain {
            outlined: true
            text: signIn.busy === null ? "Sign in" : "Waiting…"
            enabled: signIn.busy === null && providerPick.currentIndex >= 0
            onClicked: signIn.login(signIn.lists.choices[providerPick.currentIndex])
        }
    }
    // A sign-in while it runs: its page, omp's question, and Cancel.
    Rectangle {
        visible: signIn.busy !== null
        Layout.fillWidth: true
        Layout.topMargin: 6
        implicitHeight: progress.implicitHeight + 20
        radius: Theme.radius(8)
        color: "transparent"
        border.color: Theme.l2
        Accessible.role: Accessible.Grouping
        Accessible.name: signIn.busy !== null ? "Signing in to " + signIn.busy.name : ""
        ColumnLayout {
            id: progress
            x: 10
            y: 10
            width: parent.width - 20
            spacing: 6
            Label {
                visible: signIn.page === null
                text: signIn.busy !== null ? "Starting the sign-in to " + signIn.busy.name + "…" : ""
                color: Theme.t2
                font.pixelSize: Theme.body
            }
            Label {
                visible: signIn.page !== null
                Layout.fillWidth: true
                text: signIn.busy !== null ? "Sign in to " + signIn.busy.name + " on its page." : ""
                color: Theme.t1
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Label {
                visible: signIn.page !== null && signIn.page.instructions !== undefined
                Layout.fillWidth: true
                text: signIn.page !== null && signIn.page.instructions ? signIn.page.instructions : ""
                color: Theme.t2
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            RowLayout {
                visible: signIn.page !== null
                spacing: 6
                SettingRow.Plain {
                    filled: true
                    text: "Open the page"
                    onClicked: Qt.openUrlExternally(signIn.page.url)
                }
                SettingRow.Plain {
                    outlined: true
                    text: copied.running ? "Copied" : "Copy link"
                    onClicked: {
                        linkCopy.text = signIn.page.url
                        linkCopy.selectAll()
                        linkCopy.copy()
                        copied.restart()
                    }
                    Timer { id: copied; interval: 1500 }
                    TextEdit { id: linkCopy; visible: false }
                }
            }
            // omp's question (a code, an address), as the chat shows it.
            ColumnLayout {
                visible: signIn.question !== undefined
                Layout.fillWidth: true
                spacing: 4
                Label {
                    Layout.fillWidth: true
                    text: signIn.question !== undefined ? signIn.question.params.title || "" : ""
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
                RowLayout {
                    spacing: 6
                    SettingRow.Field {
                        id: code
                        Layout.preferredWidth: 260
                        placeholderText: signIn.question !== undefined ? signIn.question.params.placeholder || "" : ""
                        Accessible.name: signIn.question !== undefined ? signIn.question.params.title || "Answer" : "Answer"
                        onAccepted: finish.clicked()
                    }
                    SettingRow.Plain {
                        id: finish
                        filled: true
                        text: "Finish sign-in"
                        enabled: code.text.trim() !== ""
                        onClicked: {
                            if (signIn.question === undefined) return
                            session.answer(signIn.question.id, JSON.stringify({ value: code.text.trim() }))
                            code.text = ""
                        }
                    }
                }
            }
            SettingRow.Plain {
                outlined: true
                text: "Cancel sign-in"
                onClicked: {
                    signIn.problem = ""
                    session.hostRequest("signin:cancel", "cancel_sign_in", "{}")
                }
            }
        }
    }
    Label {
        visible: signIn.ended !== "" && signIn.busy === null
        Layout.fillWidth: true
        text: signIn.ended
        color: Theme.t2
        font.pixelSize: Theme.body
        Accessible.role: Accessible.StatusBar
    }
    Label {
        visible: signIn.problem !== ""
        Layout.fillWidth: true
        text: signIn.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }

    // A signed-in provider and the accounts omp stores for it, as omp's `/logout` lists them: each can be signed out,
    // another one added. A provider signed in some other way (an environment variable, models.yml) says where.
    component ProviderAccounts: ColumnLayout {
        id: row
        property var provider
        property int changes: 0
        property bool canAdd: true
        property var accounts: null
        property string problem: ""
        property var leaving: null
        property bool signingOut: false
        signal add()
        signal changed()
        spacing: 2
        Accessible.role: Accessible.Grouping
        Accessible.name: provider ? provider.name : ""
        function readAccounts() {
            if (!provider) return
            session.hostRequest("accounts:" + provider.id, "get_provider_accounts", JSON.stringify({ providerId: provider.id }))
        }
        onChangesChanged: readAccounts()
        Component.onCompleted: readAccounts()
        Connections {
            target: session
            function onHostAnswered(tag, failed, answer) {
                if (tag === "accounts:" + row.provider.id) {
                    if (failed) row.problem = "omp could not list the accounts: " + answer
                    else { row.accounts = JSON.parse(answer); row.problem = "" }
                } else if (tag === "logout:" + row.provider.id) {
                    row.signingOut = false
                    const label = row.leaving !== null ? row.leaving.label : ""
                    row.leaving = null
                    if (failed) { row.problem = "Could not sign " + label + " out: " + answer; return }
                    const after = JSON.parse(answer)
                    row.accounts = after
                    if (!after.removed) row.problem = label + " was signed out already."
                    row.changed()
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 6
            Label {
                Layout.fillWidth: true
                text: row.provider ? row.provider.name : ""
                color: Theme.t1
                font.pixelSize: Theme.body
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            SettingRow.Plain {
                text: "Add another account"
                enabled: row.canAdd
                onClicked: row.add()
            }
        }
        Label {
            visible: row.accounts === null && row.problem === ""
            text: "Reading its accounts…"
            color: Theme.t3
            font.pixelSize: Theme.small
        }
        Repeater {
            model: row.accounts !== null ? row.accounts.accounts : []
            delegate: RowLayout {
                required property var modelData
                Layout.fillWidth: true
                spacing: 10
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 0
                    Label { Layout.fillWidth: true; text: modelData.label; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight }
                    Label { Layout.fillWidth: true; text: modelData.detail || ""; color: Theme.t3; font.pixelSize: Theme.small; elide: Text.ElideRight }
                }
                Label {
                    visible: modelData.active === true
                    text: "Used by this chat"
                    color: Theme.ok
                    font.pixelSize: Theme.small
                }
                SettingRow.Plain {
                    text: "Sign out"
                    enabled: !row.signingOut
                    Accessible.name: "Sign out " + modelData.label
                    onClicked: { row.leaving = modelData; leave.open() }
                }
            }
        }
        Repeater {
            model: row.accounts !== null ? S.accountNotes(row.accounts) : []
            delegate: Label {
                required property var modelData
                Layout.fillWidth: true
                text: modelData
                color: Theme.t2
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        Label {
            visible: row.problem !== ""
            Layout.fillWidth: true
            text: row.problem
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }
        Rectangle { Layout.fillWidth: true; Layout.topMargin: 6; height: 1; color: Theme.l1 }
        // The web's sign-out question: what it does, Cancel, and Sign out in the bad colour.
        Dialog {
            id: leave
            parent: Overlay.overlay
            anchors.centerIn: parent
            modal: true
            width: 380
            padding: 16
            title: row.leaving !== null ? "Sign out " + row.leaving.label + "?" : ""
            background: Rectangle { radius: Theme.radius(10); color: Theme.card; border.color: Theme.l3 }
            header: Label {
                padding: 16
                bottomPadding: 0
                text: leave.title
                color: Theme.t1
                font.pixelSize: Theme.title
                font.weight: Font.Medium
                wrapMode: Text.Wrap
            }
            contentItem: Label {
                text: "omp stops using this " + (row.provider ? row.provider.name : "") + " account in every chat. You can sign in to it again here."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
                Accessible.role: Accessible.Dialog
                Accessible.name: leave.title
            }
            footer: RowLayout {
                spacing: 8
                Item { Layout.fillWidth: true }
                SettingRow.Plain {
                    Layout.bottomMargin: 12
                    outlined: true
                    text: "Cancel"
                    onClicked: { row.leaving = null; leave.close() }
                }
                SettingRow.Plain {
                    Layout.bottomMargin: 12
                    Layout.rightMargin: 12
                    danger: true
                    text: "Sign out"
                    onClicked: {
                        if (row.leaving === null) return
                        row.signingOut = true
                        row.problem = ""
                        session.hostRequest("logout:" + row.provider.id, "logout_account",
                                            JSON.stringify({ providerId: row.provider.id, credentialId: row.leaving.credentialId }))
                        leave.close()
                    }
                }
            }
        }
    }
}
