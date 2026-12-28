import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "settings.mjs" as S
import "signin.mjs" as Words
import "dashboard.mjs" as Dashboard

// Sign-in to omp's providers, at the top of Settings' Providers tab, as the web page's (`SignIn.tsx`,
// `SignInProgress.tsx`). omp signs in inside a chat, so this goes through the open chat (`session.hostRequest`): the
// providers signed in, each with its accounts and Sign out, a menu of those one can sign in to, and while a sign-in runs
// its page to open or copy, omp's question answered here (it is the chat's own question, shown there too), and Cancel.
ColumnLayout {
    id: signIn
    objectName: "provider-sign-in"
    spacing: 0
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
        Layout.topMargin: 24
        text: "Sign-in"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        visible: !signIn.chatOpen
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: "Open a chat to sign in: omp signs in inside a chat."
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        visible: signIn.chatOpen && signIn.providers === null
        Layout.topMargin: 8
        text: "Reading omp's providers…"
        WaitProbe { name: "settings: sign-in"; screen: "settings"; waiting: signIn.chatOpen && signIn.providers === null }
        color: Theme.t3
        font.pixelSize: Theme.body
    }
    Repeater {
        model: signIn.chatOpen ? signIn.lists.signedIn : []
        delegate: ProviderAccounts {
            required property var modelData
            required property int index
            Layout.fillWidth: true
            Layout.topMargin: index === 0 ? 4 : 0
            provider: modelData
            changes: signIn.changes
            canAdd: signIn.busy === null
            onAdd: signIn.login(modelData)
            onChanged: signIn.changed()
        }
    }
    Label {
        visible: signIn.chatOpen && signIn.providers !== null && signIn.lists.signedIn.length === 0
        Layout.topMargin: 8
        text: "No provider is signed in."
        color: Theme.t3
        font.pixelSize: Theme.body
    }
    RowLayout {
        visible: signIn.chatOpen && signIn.lists.choices.length > 0
        Layout.topMargin: 12
        spacing: 8
        SettingRow.Picker {
            id: providerPick
            implicitWidth: Math.max(224, implicitContentWidth + 43)
            enabled: signIn.busy === null
            model: signIn.lists.choices.map((provider) => provider.name + (provider.authenticated ? " · signed in" : ""))
            currentIndex: signIn.lists.choices.findIndex((provider) => provider.id === signIn.choice)
            displayText: currentIndex < 0 ? "Sign in to a provider" : currentText
            Accessible.name: "Provider to sign in to"
            onActivated: (index) => signIn.choice = signIn.lists.choices[index].id
        }
        AppButton {
            size: "sm"
            variant: "outline"
            text: signIn.busy === null ? "Sign in" : "Waiting…"
            enabled: signIn.busy === null && providerPick.currentIndex >= 0
            onClicked: signIn.login(signIn.lists.choices[providerPick.currentIndex])
        }
    }
    // A sign-in while it runs: its page, omp's question, and Cancel.
    SignInProgress {
        visible: signIn.busy !== null
        Layout.fillWidth: true
        Layout.topMargin: 12
        subject: signIn.busy !== null ? signIn.busy.name : ""
        onCancelling: signIn.problem = ""
    }
    Label {
        visible: signIn.ended !== "" && signIn.busy === null
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: signIn.ended
        color: Theme.t2
        font.pixelSize: Theme.body
        Accessible.role: Accessible.StatusBar
    }
    Label {
        visible: signIn.problem !== ""
        Layout.fillWidth: true
        Layout.topMargin: 8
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
        readonly property var endsAt: provider ? SignIns.endOf(provider.id) : undefined
        readonly property bool soon: endsAt !== undefined && Words.signInWarning(endsAt, SignIns.now) !== null
        signal add()
        signal changed()
        spacing: 0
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
            Layout.topMargin: 10
            spacing: 16
            Label {
                Layout.fillWidth: true
                text: row.provider ? row.provider.name : ""
                color: Theme.t1
                font.pixelSize: Theme.body
                font.weight: Font.Medium
                wrapMode: Text.Wrap
            }
            SettingRow.Plain {
                text: row.soon ? "Sign in again" : "Add another account"
                enabled: row.canAdd
                onClicked: row.add()
            }
        }
        // Until when, for a provider that says so: signed in again before then, no chat stops.
        Label {
            visible: row.endsAt !== undefined
            Layout.fillWidth: true
            Layout.topMargin: 2
            text: row.endsAt === undefined ? "" : "Signed in until " + Dashboard.timeWords(row.endsAt) + "." + (row.soon ? " Its chats stop then." : "")
            color: row.soon ? Theme.warn : Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            visible: row.accounts === null && row.problem === ""
            Layout.topMargin: 4
            text: "Reading its accounts…"
            WaitProbe { name: "settings: its accounts"; screen: "settings"; waiting: row.accounts === null && row.problem === "" }
            color: Theme.t3
            font.pixelSize: Theme.small
        }
        Repeater {
            model: row.accounts !== null ? row.accounts.accounts : []
            delegate: RowLayout {
                required property var modelData
                required property int index
                Layout.fillWidth: true
                Layout.topMargin: index === 0 ? 8 : 4
                Layout.bottomMargin: 4
                spacing: 12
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
                Layout.topMargin: row.accounts.accounts.length === 0 ? 8 : 4
                Layout.bottomMargin: 4
                text: modelData
                color: row.accounts.accounts.length === 0 ? Theme.t2 : Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        Label {
            visible: row.problem !== ""
            Layout.fillWidth: true
            Layout.topMargin: 4
            text: row.problem
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }
        Rectangle { Layout.fillWidth: true; Layout.topMargin: 10; height: 1; color: Theme.l1 }
        AppAlert {
            id: leave
            title: row.leaving !== null ? "Sign out " + row.leaving.label + "?" : ""
            words: "omp stops using this " + (row.provider ? row.provider.name : "") + " account in every chat. You can sign in to it again here."
            action: "Sign out"
            danger: true
            onAccepted: {
                if (row.leaving === null) return
                row.signingOut = true
                row.problem = ""
                session.hostRequest("logout:" + row.provider.id, "logout_account",
                                    JSON.stringify({ providerId: row.provider.id, credentialId: row.leaving.credentialId }))
            }
        }
    }
}
