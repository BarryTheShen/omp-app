import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "settings.mjs" as S

// A sign-in while it runs, as the web's `SignInProgress.tsx` (a provider's in Settings → Providers, an MCP server's in
// Settings → Tools): omp signs in inside the open chat, so its page (the chat's `signIn`, from omp's `ui_open_url`) is
// shown to open or copy, omp's question (a code, an address) is answered here as in the chat, and Cancel stops it.
Rectangle {
    id: progressBox
    // What is being signed in to, by name.
    property string subject: ""
    // The tag the cancel's answer comes back with (`hostAnswered`).
    property string cancelTag: "signin:cancel"
    signal cancelling()
    readonly property var status: session.chatStatus === "" ? ({}) : JSON.parse(session.chatStatus)
    readonly property var page: status.signIn || null
    readonly property var question: S.signInQuestion(session.asks === "" ? [] : JSON.parse(session.asks))
    implicitHeight: progress.implicitHeight + 20
    radius: Theme.radius(8)
    color: "transparent"
    border.color: Theme.l2
    Accessible.role: Accessible.Grouping
    Accessible.name: "Signing in to " + progressBox.subject
    ColumnLayout {
        id: progress
        x: 10
        y: 10
        width: parent.width - 20
        spacing: 6
        Label {
            visible: progressBox.page === null
            text: "Starting the sign-in to " + progressBox.subject + "…"
            color: Theme.t2
            font.pixelSize: Theme.body
        }
        Label {
            visible: progressBox.page !== null
            Layout.fillWidth: true
            text: "Sign in to " + progressBox.subject + " on its page."
            color: Theme.t1
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
        }
        Label {
            visible: progressBox.page !== null && progressBox.page.instructions !== undefined
            Layout.fillWidth: true
            text: progressBox.page !== null && progressBox.page.instructions ? progressBox.page.instructions : ""
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        RowLayout {
            visible: progressBox.page !== null
            spacing: 6
            SettingRow.Plain {
                filled: true
                text: "Open the page"
                onClicked: Qt.openUrlExternally(progressBox.page.url)
            }
            SettingRow.Plain {
                outlined: true
                text: copied.running ? "Copied" : "Copy link"
                onClicked: {
                    linkCopy.text = progressBox.page.url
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
            visible: progressBox.question !== undefined
            Layout.fillWidth: true
            spacing: 4
            Label {
                Layout.fillWidth: true
                text: progressBox.question !== undefined ? progressBox.question.params.title || "" : ""
                color: Theme.t1
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            RowLayout {
                spacing: 6
                SettingRow.Field {
                    id: code
                    Layout.preferredWidth: 260
                    placeholderText: progressBox.question !== undefined ? progressBox.question.params.placeholder || "" : ""
                    Accessible.name: progressBox.question !== undefined ? progressBox.question.params.title || "Answer" : "Answer"
                    onAccepted: finish.clicked()
                }
                SettingRow.Plain {
                    id: finish
                    filled: true
                    text: "Finish sign-in"
                    enabled: code.text.trim() !== ""
                    onClicked: {
                        if (progressBox.question === undefined) return
                        session.answer(progressBox.question.id, JSON.stringify({ value: code.text.trim() }))
                        code.text = ""
                    }
                }
            }
        }
        SettingRow.Plain {
            outlined: true
            text: "Cancel sign-in"
            onClicked: {
                progressBox.cancelling()
                session.hostRequest(progressBox.cancelTag, "cancel_sign_in", "{}")
            }
        }
    }
}
