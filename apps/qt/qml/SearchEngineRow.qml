import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "search.mjs" as Search

// One search engine of the Web search role's page (`SearchEngines.qml`, its `host`), as the web's `EngineRow` and
// `EngineDetails`: a row with its standing, place in the order and where its key comes from; opened, its key (a masked
// field, Replace and Remove for a key saved in omp), the sign-in of an engine that signs in, its place in the order and
// a real test search. The typed key lives only in the field until omp has it.
ColumnLayout {
    id: row
    property var host
    property var engine
    property string draft: ""
    property bool shown: false
    property bool replacing: false
    property bool confirming: false

    readonly property string standing: Search.standingOf(engine)
    readonly property var rowState: host.stateOf(engine.id)
    readonly property bool busy: rowState.busy !== ""
    readonly property bool open: host.opened === engine.id
    readonly property int place: host.order.indexOf("web/" + engine.id)
    readonly property bool inFallbacks: host.base.includes("web/" + engine.id)
    readonly property var engineModel: host.modelAt("web/" + engine.id)
    readonly property bool saved: engine.key !== undefined && engine.key.from === "saved"
    readonly property bool keyField: engine.access === "key" && (!saved || replacing)
    readonly property string providerName: engine.keyProviderName === undefined ? engine.name : engine.keyProviderName
    readonly property var keyless: Search.keylessNote(engine)
    readonly property var other: Search.otherKeyWords(engine)

    // omp has the key once it reports it saved: the field lets it go.
    onSavedChanged: if (saved) {
        draft = ""
        shown = false
        replacing = false
    }

    spacing: 0

    Rectangle {
        Layout.fillWidth: true
        implicitHeight: 36
        radius: Theme.radius(6)
        color: rowHover.hovered ? Theme.l1 : "transparent"
        border.width: row.open ? 1 : 0
        border.color: Theme.l2
        activeFocusOnTab: true
        Accessible.role: Accessible.Button
        Accessible.name: row.engine.name + ": " + Search.keyWords(row.engine)
            + (row.place === 0 ? ", searches first" : row.place > 0 ? ", " + (row.place + 1) + " in the order" : "")
        Keys.onReturnPressed: row.host.opened = row.open ? "" : row.engine.id
        Keys.onEnterPressed: row.host.opened = row.open ? "" : row.engine.id
        Keys.onSpacePressed: row.host.opened = row.open ? "" : row.engine.id
        HoverHandler { id: rowHover }
        TapHandler { onTapped: row.host.opened = row.open ? "" : row.engine.id }
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 10
            anchors.rightMargin: 10
            spacing: 8
            Icon { shape: "chevron-right"; size: 14; color: Theme.t3; rotation: row.open ? 90 : 0 }
            EngineDot { standing: row.standing }
            Label { text: row.engine.name; color: Theme.t1; font.pixelSize: Theme.px(13); elide: Text.ElideRight; Layout.maximumWidth: 220 }
            Label {
                visible: row.place >= 0
                text: row.place === 0 ? "searches first" : (row.place + 1) + " in order"
                color: Theme.accentInk
                font.pixelSize: Theme.px(11)
            }
            Item { Layout.fillWidth: true }
            Label {
                Layout.maximumWidth: 260
                text: Search.keyWords(row.engine)
                color: Theme.t2
                font.pixelSize: Theme.small
                elide: Text.ElideRight
                HoverHandler { id: wordsHover }
                ToolTip.visible: wordsHover.hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: Search.DOT_WORDS[row.standing]
            }
        }
    }

    // Opened: the key, the sign-in, the order and a test search.
    ColumnLayout {
        visible: row.open
        Layout.fillWidth: true
        Layout.leftMargin: 32
        Layout.rightMargin: 10
        Layout.topMargin: 4
        Layout.bottomMargin: 12
        spacing: 8
        Label {
            visible: row.keyless !== null
            Layout.fillWidth: true
            text: row.keyless === null ? "" : row.keyless
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        // A key saved in omp: Replace or Remove it.
        Flow {
            visible: row.engine.access === "key" && row.saved && !row.replacing
            Layout.fillWidth: true
            spacing: 8
            Label {
                height: 24
                verticalAlignment: Text.AlignVCenter
                text: row.engine.savedKeys > 1 ? row.engine.savedKeys + " keys are saved in omp." : "A key is saved in omp."
                color: Theme.t2
                font.pixelSize: Theme.small
            }
            SettingRow.Plain {
                implicitHeight: 24
                outlined: true
                enabled: !row.busy
                text: "Replace key"
                onClicked: {
                    row.replacing = true
                    keyInput.forceActiveFocus()
                }
            }
            SettingRow.Plain {
                visible: !row.confirming
                implicitHeight: 24
                enabled: !row.busy
                text: "Remove key"
                onClicked: row.confirming = true
            }
            Label {
                visible: row.confirming
                height: 24
                verticalAlignment: Text.AlignVCenter
                text: "Remove it? omp stops using it."
                color: Theme.t1
                font.pixelSize: Theme.small
            }
            SettingRow.Plain {
                visible: row.confirming
                implicitHeight: 24
                danger: true
                enabled: !row.busy
                text: "Remove"
                onClicked: {
                    row.confirming = false
                    row.host.removeKey(row.engine.id)
                }
            }
            SettingRow.Plain {
                visible: row.confirming
                implicitHeight: 24
                text: "Keep it"
                onClicked: row.confirming = false
            }
        }
        // The key field: masked, saved in omp's store through the chat.
        ColumnLayout {
            visible: row.keyField
            Layout.fillWidth: true
            spacing: 6
            Label {
                visible: row.other !== null
                Layout.fillWidth: true
                text: row.other === null ? "" : row.other
                color: Theme.t2
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            Label { text: row.engine.name + " API key"; color: Theme.t2; font.pixelSize: Theme.small }
            RowLayout {
                Layout.fillWidth: true
                spacing: 6
                SettingRow.Field {
                    id: keyInput
                    Layout.fillWidth: true
                    font.family: Theme.mono
                    echoMode: row.shown ? TextInput.Normal : TextInput.Password
                    inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhNoAutoUppercase | Qt.ImhHiddenText
                    maximumLength: 4096
                    placeholderText: row.engine.keyHint === undefined ? "API key" : row.engine.keyHint
                    text: row.draft
                    enabled: row.rowState.busy !== "save"
                    Accessible.name: row.engine.name + " API key"
                    onTextEdited: row.draft = text
                    onAccepted: saveButton.clicked()
                }
                SettingRow.Plain {
                    shape: row.shown ? "eye-off" : "eye"
                    leftPadding: 6
                    rightPadding: 6
                    Accessible.name: row.shown ? "Hide the key" : "Show the key"
                    Accessible.checkable: true
                    Accessible.checked: row.shown
                    onClicked: row.shown = !row.shown
                }
                SettingRow.Plain {
                    id: saveButton
                    filled: true
                    enabled: row.draft.trim() !== "" && !row.busy
                    text: row.rowState.busy === "save" ? "Saving…" : "Save"
                    onClicked: if (enabled) row.host.saveKey(row.engine.id, row.draft.trim())
                }
                SettingRow.Plain {
                    visible: row.saved
                    text: "Cancel"
                    onClicked: {
                        row.replacing = false
                        row.draft = ""
                        row.shown = false
                    }
                }
            }
            SettingRow.Plain {
                visible: row.engine.keyPage !== undefined
                leftPadding: 0
                shape: "external-link"
                text: "Get a " + row.engine.name + " key"
                Accessible.role: Accessible.Link
                onClicked: Qt.openUrlExternally(row.engine.keyPage)
            }
            Label {
                visible: row.engine.keyHelp !== undefined
                Layout.fillWidth: true
                text: row.engine.keyHelp === undefined ? "" : row.engine.keyHelp
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            Label {
                visible: row.engine.sharedWithModels
                Layout.fillWidth: true
                text: "This is also " + row.providerName + "'s key for its chat models."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        // An engine that signs in: its provider's sign-in, in the chat.
        ColumnLayout {
            visible: row.engine.access === "sign_in"
            Layout.fillWidth: true
            spacing: 6
            Label {
                visible: row.engine.key !== undefined && row.engine.key.from === "signed_in"
                text: "Signed in to " + row.providerName + "."
                color: Theme.t2
                font.pixelSize: Theme.small
            }
            SettingRow.Plain {
                visible: !(row.engine.key !== undefined && row.engine.key.from === "signed_in")
                outlined: true
                enabled: !row.busy
                text: row.rowState.busy === "sign-in" ? "Waiting…" : "Sign in to " + row.providerName
                onClicked: row.host.signIn(row.engine)
            }
            SignInProgress {
                visible: row.rowState.busy === "sign-in"
                Layout.fillWidth: true
                subject: row.providerName
                cancelTag: "search:cancel"
            }
        }
        Label {
            visible: row.engine.access === "none" && row.standing === "setup"
            Layout.fillWidth: true
            text: Search.keyWords(row.engine) + "."
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            SettingRow.Plain {
                implicitHeight: 24
                outlined: true
                enabled: !row.host.owner.pending && row.place !== 0 && row.engineModel !== undefined
                text: row.place === 0 ? "Searches first" : "Search with this first"
                onClicked: if (row.engineModel !== undefined) row.host.owner.assign(row.engineModel)
            }
            SettingRow.Plain {
                implicitHeight: 24
                enabled: !row.host.owner.pending && row.place !== 0
                text: row.inFallbacks ? "Remove from the order" : "Add as a fallback"
                onClicked: row.host.setOrder(row.inFallbacks
                                             ? row.host.base.filter((each) => each !== "web/" + row.engine.id)
                                             : row.host.base.concat(["web/" + row.engine.id]))
            }
            SettingRow.Plain {
                implicitHeight: 24
                enabled: !row.busy
                text: row.rowState.busy === "test" ? "Searching…" : "Test search"
                onClicked: {
                    row.host.patchRow(row.engine.id, { note: null })
                    row.host.test(row.engine.id, "")
                }
            }
        }
        Label {
            visible: row.rowState.note !== null
            Layout.fillWidth: true
            text: row.rowState.note === null ? "" : row.rowState.note.text
            color: row.rowState.note !== null && row.rowState.note.ok ? Theme.ok : Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.StatusBar
        }
    }
}
