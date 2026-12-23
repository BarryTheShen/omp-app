import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "inbox.mjs" as I

// The bell in the sidebar's foot, with how many chats need a look, and the inbox it opens, as the web's
// (`apps/ui/src/inbox/InboxButton.tsx`): the chats waiting for you, then what runs settled with while you were
// elsewhere. A row takes you to its chat; Clear empties the settled rows. The rows are the session's (`omp_core::inbox`).
ToolButton {
    id: bell
    required property var appSession
    // The session a row opens its chat in: the focused pane's, as the chat list opens there (#14).
    property var openIn: appSession
    readonly property var rows: I.inboxRows(appSession.inbox)
    readonly property bool waiting: rows.some((row) => row.state === "waiting")
    readonly property bool settled: rows.some((row) => row.state !== "waiting")

    /** Opens the inbox: the palette's Inbox. */
    function show() {
        inboxPopup.open()
    }

    Accessible.name: I.bellName(rows.length)
    ToolTip.visible: hovered && !inboxPopup.opened
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: "Inbox"
    onClicked: inboxPopup.opened ? inboxPopup.close() : inboxPopup.open()
    implicitWidth: 24
    implicitHeight: 24
    // The content is the whole button: with the style's padding it was about 12 px wide, and the count, placed from its
    // right edge, covered the bell (0.2.15, owner's report "icons gone").
    padding: 0
    contentItem: Item {
        Icon {
            anchors.centerIn: parent
            shape: "bell"
            color: bell.waiting ? Theme.warn : bell.hovered || inboxPopup.opened ? Theme.t1 : Theme.t3
        }
        // The count, on the bell's corner.
        Rectangle {
            visible: bell.rows.length > 0
            x: parent.width - width + 2
            y: -2
            height: Theme.px(14)
            width: Math.max(height, countLabel.implicitWidth + 4)
            radius: height / 2
            color: Theme.accent
            Label {
                id: countLabel
                anchors.centerIn: parent
                text: bell.rows.length
                color: Theme.accentInk
                font.pixelSize: Theme.px(10)
                font.weight: Font.Medium
            }
        }
    }
    background: Rectangle {
        radius: Theme.radius(4)
        color: bell.hovered || inboxPopup.opened ? Theme.l1 : "transparent"
    }

    Popup {
        id: inboxPopup
        objectName: "inbox"
        // Above the bell, its left edge at the bell's (the web's side="top", align="start").
        x: 0
        y: -height - 4
        width: 320
        padding: 6
        focus: true
        // The web's popover (`w-80 gap-1 p-1.5`): its surface, 8 px corners, the ring.
        background: PopSurface { radius: Theme.radius(8) }
        contentItem: ColumnLayout {
            spacing: 4
            RowLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 6
                Layout.rightMargin: 2
                Layout.topMargin: 2
                Layout.bottomMargin: 2
                Label {
                    Layout.fillWidth: true
                    text: "Inbox"
                    color: Theme.t1
                    font.pixelSize: Theme.body
                }
                AppButton {
                    variant: "ghost"
                    words: Theme.t1
                    size: "sm"
                    text: "Clear"
                    enabled: bell.settled
                    onClicked: bell.appSession.clearInbox()
                }
            }
            Label {
                visible: bell.rows.length === 0
                Layout.leftMargin: 6
                Layout.topMargin: 4
                Layout.bottomMargin: 8
                text: "Nothing needs you."
                color: Theme.t3
                font.pixelSize: Theme.body
            }
            ListView {
                id: inboxList
                SmoothScroll {}
                visible: bell.rows.length > 0
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(contentHeight, 384)
                clip: true
                Accessible.role: Accessible.List
                Accessible.name: "Chats that need a look"
                KeyedRows { id: inboxRows; view: inboxList; items: bell.rows; keyOf: (item) => item.threadId }
                model: inboxRows.model
                delegate: ItemDelegate {
                    id: rowItem
                    required property string json
                    readonly property var modelData: JSON.parse(json)
                    width: inboxList.width
                    padding: 6
                    Accessible.name: rowItem.modelData.title + ", " + I.SAID[rowItem.modelData.state]
                    onClicked: {
                        inboxPopup.close()
                        bell.openIn.openChat(rowItem.modelData.threadId, rowItem.modelData.sessionFile)
                    }
                    background: Rectangle {
                        radius: Theme.radius(6)
                        color: rowItem.hovered || rowItem.visualFocus ? Theme.l2 : "transparent"
                    }
                    contentItem: ColumnLayout {
                        spacing: 2
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 8
                            Rectangle {
                                width: 6
                                height: 6
                                radius: 3
                                color: Theme[I.DOT[rowItem.modelData.state]]
                            }
                            Label {
                                Layout.fillWidth: true
                                text: rowItem.modelData.title
                                color: Theme.t1
                                font.pixelSize: Theme.body
                                elide: Text.ElideRight
                            }
                            Label {
                                text: Qt.formatTime(new Date(rowItem.modelData.at), "hh:mm AP")
                                color: Theme.t3
                                font.pixelSize: Theme.small
                            }
                        }
                        Label {
                            Layout.leftMargin: 14
                            text: I.SAID[rowItem.modelData.state]
                            color: Theme.t2
                            font.pixelSize: Theme.px(12)
                        }
                        Label {
                            visible: rowItem.modelData.reason !== ""
                            Layout.leftMargin: 14
                            Layout.fillWidth: true
                            text: rowItem.modelData.reason
                            color: Theme.t3
                            font.pixelSize: Theme.px(12)
                            wrapMode: Text.Wrap
                            maximumLineCount: 2
                            elide: Text.ElideRight
                        }
                    }
                }
            }
        }
    }
}
