import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/round.mjs" as R

// The window of a round of questions (`Round.qml`), as the web's (`QuestionRound.tsx`): how far it is and × to leave; the
// one line of what was just answered, with the way back; then the question, or the end. It is as tall for a short question
// as for a long one, so its keys stay where they are. A question's thread, or a file its words name, opens in its place,
// and going back comes to the same question.
Popup {
    id: dialog
    required property var round
    readonly property alias filePlace: fileHolder
    readonly property var now: round.state.round
    readonly property var item: now === null || now.endedAt !== null ? null : now.left[0] ?? null
    /** What the page shows: the question by its key, the end by its time, or "" until the questions are read. */
    readonly property string pageKey: now === null ? "" : item === null ? "end " + now.endedAt : item.key
    /** The first question comes with the window; the others slide in. */
    property bool begun: false
    modal: true
    focus: true
    parent: Overlay.overlay
    anchors.centerIn: Overlay.overlay
    width: Math.min(Theme.px(640), Overlay.overlay.width - 32)
    height: Math.min(Theme.px(704), Overlay.overlay.height - 32)
    padding: 0
    // Esc goes back a step first (`stepBack`).
    closePolicy: Popup.CloseOnPressOutside
    background: PopSurface {}
    Overlay.modal: Scrim {}
    onClosed: round.close()

    // Its own clock, not `Qt.callLater`: that one calls also once the window is gone.
    onPageKeyChanged: turning.restart()
    Timer { id: turning; interval: 0; onTriggered: dialog.turn() }
    Component.onCompleted: turn()
    property string turned: ""
    /** The next page takes the last one's place, once the press that brought it is over. */
    function turn() {
        if (pageKey === turned) return
        turned = pageKey
        page.sourceComponent = null
        page.sourceComponent = item === null ? end : item.kind === "omp" ? stops : question
        begun = true
        if (!page.hidden) page.item.takeKeys()
    }
    /** Esc: a field that was written in gives up its caret; a file or a thread goes back to the question; else it closes. */
    function stepBack() {
        const focused = surface.Window.activeFocusItem
        if (focused !== null && focused.cursorPosition !== undefined && focused.text !== "" && focused.readOnly !== true) surface.rest()
        else if (file.visible) round.fileLeft()
        else if (round.thread !== "") round.closeThread()
        else close()
    }

    contentItem: FocusScope {
        id: surface
        focus: true
        Accessible.role: Accessible.Dialog
        Accessible.name: "Questions, one at a time"
        function rest() {
            if (page.hidden || page.item === null) nowhere.forceActiveFocus()
            else page.item.rest()
        }
        Keys.onEscapePressed: (event) => { event.accepted = true; dialog.stepBack() }
        // A button that has the keys is pressed by Enter too, as on the web.
        Keys.onPressed: (event) => {
            const focused = surface.Window.activeFocusItem
            if ((event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter) || focused?.click === undefined) return
            event.accepted = true
            if (!event.isAutoRepeat) focused.click()
        }
        Item { id: nowhere; focus: true }

        ColumnLayout {
            anchors.fill: parent
            spacing: 0
            visible: !page.hidden
            // How far it is.
            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: 8
                Layout.leftMargin: 20
                Layout.rightMargin: 8
                spacing: 12
                Rectangle {
                    objectName: "round-bar"
                    readonly property var place: dialog.now === null ? null : R.placeIn(dialog.now)
                    // At the end there is nothing left to say it of; its room stays, so × does.
                    opacity: dialog.now !== null && dialog.item === null ? 0 : 1
                    Layout.fillWidth: true
                    implicitHeight: 6
                    radius: 3
                    color: Theme.l2
                    Accessible.role: Accessible.ProgressBar
                    Accessible.name: "Questions done"
                    Rectangle {
                        width: parent.place === null || parent.place.of === 0 ? 0 : parent.width * parent.place.done / parent.place.of
                        height: parent.height
                        radius: 3
                        color: Theme.accentFill
                        Behavior on width { NumberAnimation { duration: 300; easing.type: Easing.OutCubic } }
                    }
                }
                Label {
                    objectName: "round-place"
                    visible: dialog.item !== null
                    text: visible ? R.placeIn(dialog.now).at + " of " + R.placeIn(dialog.now).of : ""
                    color: Theme.t3
                    font.pixelSize: Theme.body
                    font.features: ({ "tnum": 1 })
                }
                AppButton {
                    implicitWidth: 28
                    variant: "ghost"
                    size: "sm"
                    shape: "x"
                    words: Theme.t2
                    focusPolicy: Qt.TabFocus
                    Accessible.name: "Close"
                    onClicked: dialog.close()
                }
            }
            // What was just answered, and the way back. Its room is always there, so nothing moves.
            RowLayout {
                id: heldLine
                readonly property var held: dialog.now?.held ?? null
                Layout.fillWidth: true
                Layout.leftMargin: 20
                Layout.rightMargin: 20
                Layout.preferredHeight: 36
                Layout.minimumHeight: 36
                spacing: 12
                Label {
                    objectName: "round-held"
                    Layout.fillWidth: true
                    text: heldLine.held !== null ? R.heldWords(heldLine.held, Date.now())
                        : dialog.now?.elsewhere ? "Answered in another place" : ""
                    textFormat: Text.PlainText
                    color: Theme.t3
                    font.pixelSize: Theme.body
                    elide: Text.ElideRight
                    maximumLineCount: 1
                    Accessible.role: Accessible.StaticText
                    Accessible.name: text
                }
                AppButton {
                    visible: heldLine.held !== null && heldLine.held.given.kind === "answer"
                        && heldLine.held.given.answer.picked.length > 0 && heldLine.held.given.answer.note === undefined
                    variant: "link"
                    text: "Add a note"
                    focusPolicy: Qt.TabFocus
                    onClicked: dialog.round.run.takeBack(true)
                }
                AppButton {
                    visible: heldLine.held !== null
                    variant: "link"
                    text: "Take back"
                    focusPolicy: Qt.TabFocus
                    onClicked: dialog.round.run.takeBack()
                }
            }
            Loader {
                id: page
                /** A thread or a file lies in its place. */
                readonly property bool hidden: dialog.round.thread !== "" || file.visible
                Layout.fillWidth: true
                Layout.fillHeight: true
                onHiddenChanged: if (!hidden) back.restart()
                Timer { id: back; interval: 0; onTriggered: if (page.item !== null) page.item.takeKeys() }
            }
        }
        // Said only when the line is slow: it would flash before the first question.
        Label {
            x: 20
            y: 44
            visible: dialog.now === null && slow.done
            text: "Reading…"
            color: Theme.t3
            font.pixelSize: Theme.body
            Timer { id: slow; property bool done: false; interval: 500; running: true; onTriggered: done = true }
            WaitProbe { name: "questions: one at a time"; screen: "questions"; waiting: dialog.now === null }
        }
        Loader {
            id: thread
            anchors.fill: parent
            active: dialog.round.thread !== ""
            visible: active && !file.visible
            onLoaded: item.forceActiveFocus()
            sourceComponent: ThreadView {
                bench: dialog.round.bench
                threadId: dialog.round.thread
                backTo: "Questions"
            }
        }
        // A file that a question or its thread names (`FileViewer`, which the window has one of).
        ColumnLayout {
            id: file
            anchors.fill: parent
            visible: fileHolder.children.length > 0
            spacing: 0
            PanelButton {
                Layout.leftMargin: 4
                Layout.topMargin: 6
                shape: "arrow-left"
                text: "Questions"
                onClicked: dialog.round.fileLeft()
            }
            Item { id: fileHolder; Layout.fillWidth: true; Layout.fillHeight: true }
        }
    }

    Component {
        id: question
        RoundQuestion {
            round: dialog.round
            item: dialog.item
            slides: dialog.begun
        }
    }
    Component {
        id: stops
        RoundStop {
            round: dialog.round
            item: dialog.item
        }
    }
    Component {
        id: end
        RoundEnd {
            round: dialog.now
            oneChat: dialog.round.chat !== ""
            toDo: dialog.round.toDo
            onToDoWanted: dialog.round.goOn()
            onDone: dialog.close()
        }
    }
}
