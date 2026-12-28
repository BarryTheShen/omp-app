import QtQuick
import QtQuick.Controls
import QtTest

// What lies over the page (`PopSurface`) keeps its presses: a card that only a `TapHandler` takes is pressed, and the
// picture behind it in the chat is not.
Item {
    id: window
    width: 400
    height: 400
    property int behind: 0
    property int menuBehind: 0
    Rectangle {
        anchors.fill: parent
        TapHandler { onTapped: window.behind += 1 }
        TapHandler { acceptedButtons: Qt.RightButton; onTapped: window.menuBehind += 1 }
    }
    component Content: Item {
        property int card: 0
        property int row: 0
        property int button: 0
        property alias cardItem: cardOf
        property alias list: listOf
        property alias buttonItem: buttonOf
        implicitWidth: 200
        implicitHeight: 200
        Rectangle { id: cardOf; width: 200; height: 40; TapHandler { onTapped: parent.parent.card += 1 } }
        ListView {
            id: listOf
            y: 50
            width: 200
            height: 60
            clip: true
            model: 10
            delegate: Rectangle {
                required property int index
                width: 200
                height: 30
                TapHandler { onTapped: listOf.parent.row += 1 }
            }
        }
        Button { id: buttonOf; y: 120; width: 200; height: 30; onClicked: parent.button += 1 }
    }
    Popup { id: dialog; x: 100; y: 100; padding: 0; modal: true; background: PopSurface {} contentItem: Content { id: inDialog } }
    Popup { id: menu; x: 100; y: 100; padding: 0; background: PopSurface {} contentItem: Content { id: inMenu } }

    TestCase {
        name: "PopSurface"
        when: windowShown
        function init() {
            window.behind = 0
            window.menuBehind = 0
            // A list that a finger left moving takes the next press to stand still.
            for (const list of [inDialog.list, inMenu.list]) { list.cancelFlick(); list.contentY = 0 }
        }
        function cleanup() { dialog.close(); menu.close(); tryVerify(() => !dialog.visible && !menu.visible) }

        function test_pressesStayInIt_data() {
            return [{ tag: "dialog", popup: dialog, content: inDialog }, { tag: "menu", popup: menu, content: inMenu }]
        }
        function test_pressesStayInIt(data) {
            data.popup.open()
            tryVerify(() => data.popup.opened)
            const held = data.content
            for (let turn = 1; turn <= 2; turn += 1) {
                mouseClick(held.cardItem)
                compare(held.card, turn, "the card")
                mouseClick(held.list, 100, 15)
                compare(held.row, turn, "the list's row")
                mouseClick(held.buttonItem)
                compare(held.button, turn, "the button")
                mouseClick(held, 100, 180)
                mouseClick(held.cardItem, 100, 20, Qt.RightButton)
            }
            compare(window.behind, 0, "the page behind it")
            compare(window.menuBehind, 0, "the page behind it, by the right button")
            verify(data.popup.opened)
        }
        // By a finger: the list scrolls, and a tap is the row's alone.
        function test_aFingerScrollsItsList() {
            dialog.open()
            tryVerify(() => dialog.opened)
            const before = inDialog.row
            const touch = touchEvent(inDialog.list)
            touch.press(1, inDialog.list, 100, 50).commit()
            for (let y = 45; y >= 5; y -= 5) { touch.move(1, inDialog.list, 100, y).commit(); wait(16) }
            touch.release(1, inDialog.list, 100, 5).commit()
            verify(inDialog.list.contentY > 0)
            compare(inDialog.row, before)
            compare(window.behind, 0)
        }
        // The page is pressed as before once nothing lies over it.
        function test_thePageIsPressedWithoutIt() {
            mouseClick(window, 200, 120)
            compare(window.behind, 1)
        }
    }
}
