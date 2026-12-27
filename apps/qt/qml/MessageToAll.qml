import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "toall.mjs" as T

// One message to all agents and chats: a box that sends it, and under it the ones that were sent (the web's
// `standing/MessageToAll.tsx` and `useToAll.ts`). It lives as long as its window, so what was typed stands there when it is
// opened again, and what was refused comes back into it.
AppDialog {
    id: dialog
    objectName: "to-all-dialog"
    required property var session
    /** An agent's name, by its id. */
    required property var nameOf
    signal threadWanted(string id, var entry)
    signal chatWanted(string id)
    title: T.TO_ALL.title
    description: T.TO_ALL.about
    wide: 512

    property var typed: T.newToAll()
    /** Why the last one was not sent, or not taken back. */
    property string problem: ""
    /** What the server has of them; null until it was read once. */
    property var read: null
    property string notRead: ""
    /** Those the server has not answered for. */
    property var sending: []
    /** When Take back was pressed, by the ids of those it was pressed for. */
    property var taking: ({})
    readonly property var sent: T.listed(read, sending, taking)
    property double now: Date.now()
    property bool reading: false
    property bool again: false
    /** What was answered here since the start: a reading that began before the last of it is older. */
    property int answered: 0
    readonly property PortCalls calls: PortCalls {}

    function show() {
        if (read === null) {
            const kept = session.keptAnswer("A0.broadcasts", "list", "{}", false)
            if (kept !== "") read = JSON.parse(kept).broadcasts
        }
        open()
    }
    onOpened: {
        now = Date.now()
        look()
        words.forceActiveFocus()
    }
    Timer { interval: 60000; running: dialog.visible; repeat: true; onTriggered: dialog.now = Date.now() }
    Connections {
        target: dialog.session
        // Every chat that reads one is a change: they come many at a time.
        function onBroadcastsChanged() { dialog.look() }
        function onServerChanged() {
            dialog.read = null
            dialog.notRead = ""
            dialog.sending = []
            dialog.taking = {}
        }
    }
    function look() {
        if (!visible) return
        again = true
        if (!reading) readOnce()
    }
    function readOnce() {
        again = false
        reading = true
        const since = answered
        const over = () => {
            dialog.reading = false
            if (dialog.again) dialog.look()
        }
        calls.fresh("A0.broadcasts", "list", {}, (answer) => {
            if (since === dialog.answered) {
                dialog.read = answer.broadcasts
                dialog.notRead = ""
            } else dialog.again = true
            over()
        }, (words) => {
            dialog.notRead = words
            over()
        })
    }
    function take(one) {
        answered += 1
        read = T.withOne(read, one)
    }

    function type(change) { typed = T.changedToAll(typed, change) }
    function send() {
        const one = typed
        if (T.toAllLacks(one) !== null) return
        const shown = T.onItsWayToAll(one, Date.now())
        const over = () => dialog.sending = dialog.sending.filter(({ call }) => call !== one.call)
        problem = ""
        typed = T.newToAll()
        now = shown.at
        sending = sending.concat([shown])
        calls.call("A0.broadcasts", "send",
                   { text: shown.text, to: one.to, hours: one.hours, zone: session.timeZone(), call: one.call }, (answer) => {
            dialog.take(answer)
            over()
        }, (words) => {
            over()
            dialog.typed = T.backInForm(one, dialog.typed)
            dialog.failed("Not sent: " + words)
        })
    }
    function takeBack(id) {
        const pressed = {}
        pressed[id] = Date.now()
        const over = () => {
            const left = Object.assign({}, dialog.taking)
            delete left[id]
            dialog.taking = left
        }
        problem = ""
        now = pressed[id]
        taking = Object.assign({}, taking, pressed)
        calls.call("A0.broadcasts", "takeBack", { id: id }, (answer) => {
            dialog.take(answer)
            over()
        }, (words) => {
            over()
            dialog.failed("Not taken back: " + words)
        })
    }
    function failed(words) {
        problem = words
        // Closed since: it comes back, or nobody would know.
        show()
    }

    ColumnLayout {
        id: form
        Layout.fillWidth: true
        spacing: 12
        NamedField {
            label: T.TO_ALL.field
            AppArea {
                id: words
                objectName: "to-all-text"
                Layout.fillWidth: true
                Layout.minimumHeight: 4 * Theme.px(20) + 18
                most: T.TEXT_MAX
                Accessible.name: T.TO_ALL.field
                // What it holds is the form's: emptied as it is sent, and back again when it was refused.
                readonly property string wanted: dialog.typed.text
                onWantedChanged: if (text !== wanted) {
                    text = wanted
                    cursorPosition = length
                }
                onTextChanged: if (text !== dialog.typed.text) dialog.type({ text: text })
                Keys.onPressed: (event) => {
                    if (event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter || !(event.modifiers & Qt.ControlModifier)) return
                    event.accepted = true
                    dialog.send()
                }
                Keys.onTabPressed: nextItemInFocusChain().forceActiveFocus(Qt.TabFocusReason)
                Keys.onBacktabPressed: nextItemInFocusChain(false).forceActiveFocus(Qt.BacktabFocusReason)
            }
        }
        Flow {
            Layout.fillWidth: true
            spacing: 32
            Column {
                spacing: 4
                Accessible.role: Accessible.Grouping
                Accessible.name: T.TO_ALL.to
                Head { text: T.TO_ALL.to }
                Row {
                    spacing: 16
                    AppCheck {
                        implicitHeight: 28
                        text: "Agents"
                        checked: dialog.typed.to.agents
                        onToggled: dialog.type({ to: { agents: checked, chats: dialog.typed.to.chats } })
                    }
                    AppCheck {
                        implicitHeight: 28
                        text: "Chats"
                        checked: dialog.typed.to.chats
                        onToggled: dialog.type({ to: { agents: dialog.typed.to.agents, chats: checked } })
                    }
                }
            }
            Column {
                spacing: 4
                Head { text: T.TO_ALL.counts }
                AppSelect {
                    implicitWidth: 128
                    Accessible.name: T.TO_ALL.counts
                    model: T.HOURS.map(T.hoursWords)
                    currentIndex: T.HOURS.indexOf(dialog.typed.hours)
                    onActivated: (index) => dialog.type({ hours: T.HOURS[index] })
                }
            }
        }
        Head {
            Layout.fillWidth: true
            visible: dialog.typed.hours === null && dialog.typed.to.agents
            text: T.TO_ALL.forGood
            color: Theme.t3
            wrapMode: Text.Wrap
        }
        Problem { Layout.fillWidth: true; text: dialog.problem }
        AppButton { text: T.TO_ALL.send; enabled: T.toAllLacks(dialog.typed) === null; onClicked: dialog.send() }
    }

    ColumnLayout {
        visible: dialog.sent === null ? dialog.notRead !== "" : dialog.sent.length > 0
        Layout.fillWidth: true
        Layout.topMargin: 4
        spacing: 8
        Head { text: T.TO_ALL.sent; color: Theme.t3; font.weight: Font.Medium; Accessible.role: Accessible.Heading }
        Head { Layout.fillWidth: true; visible: dialog.sent === null; text: dialog.notRead; color: Theme.t3; wrapMode: Text.Wrap }
        ListView {
            id: list
            objectName: "to-all-sent"
            SmoothScroll {}
            visible: dialog.sent !== null
            Layout.fillWidth: true
            // What the window leaves it under the form, and a part of it in a window that leaves too little.
            Layout.preferredHeight: Math.min(contentHeight, Math.max(120, (dialog.parent ? dialog.parent.height : 0) - form.implicitHeight - 190))
            Accessible.role: Accessible.List
            Accessible.name: T.TO_ALL.sent
            clip: true
            spacing: 8
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            KeyedRows { id: rows; view: list; items: dialog.sent ?? []; keyOf: (one) => one.call }
            model: rows.model
            delegate: Sent {}
        }
    }
    WaitProbe { name: "message to all: sent ones"; screen: "agent"; waiting: dialog.sent === null && dialog.notRead === "" }

    component Head: Label { color: Theme.t2; font.pixelSize: Theme.small }

    /** One that was sent: its words, until when it counts, who has read it, and what takes it back. */
    component Sent: Rectangle {
        id: card
        required property string json
        readonly property var one: JSON.parse(json)
        readonly property bool onItsWay: one.onItsWay === true
        width: ListView.view ? ListView.view.width : 0
        implicitHeight: inside.implicitHeight + 16
        radius: Theme.radius(8)
        color: "transparent"
        border.color: Theme.l2
        Accessible.role: Accessible.ListItem
        Accessible.name: top.text
        ColumnLayout {
            id: inside
            x: 12
            y: 8
            width: parent.width - 24
            spacing: 4
            Head { id: top; Layout.fillWidth: true; text: T.sentLine(card.one, dialog.now); textFormat: Text.PlainText; color: Theme.t3; wrapMode: Text.Wrap }
            MarkdownText {
                Layout.fillWidth: true
                markdown: card.one.text
                session: dialog.session
                fontSize: Theme.px(13)
                onOpenThread: (id) => dialog.goTo(() => dialog.threadWanted(id, undefined))
                onSaid: (text) => dialog.problem = text
            }
            Loader {
                Layout.fillWidth: true
                active: card.one.quotes.length > 0
                visible: active
                sourceComponent: EntryQuotes {
                    quotes: card.one.quotes
                    onThreadWanted: (id, entry) => dialog.goTo(() => dialog.threadWanted(id, entry))
                    onChatWanted: (id) => dialog.goTo(() => dialog.chatWanted(id))
                }
            }
            RowLayout {
                Layout.fillWidth: true
                Layout.minimumHeight: 28
                spacing: 8
                Head {
                    objectName: "to-all-stands"
                    Layout.fillWidth: true
                    text: card.onItsWay ? "Sending…" : T.countsLine(card.one, dialog.now) + " · " + T.readBy(card.one, dialog.nameOf)
                    textFormat: Text.PlainText
                    color: Theme.t3
                    wrapMode: Text.Wrap
                }
                AppButton {
                    visible: !card.onItsWay && !T.isOver(card.one, dialog.now)
                    variant: "ghost"
                    size: "sm"
                    text: T.TO_ALL.takeBack
                    onClicked: dialog.takeBack(card.one.id)
                }
            }
        }
    }
    function goTo(place) {
        close()
        place()
    }
}
