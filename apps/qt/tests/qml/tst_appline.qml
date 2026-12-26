import QtQuick
import QtTest

// `AppLine` and `FoldLine`: where a setting's words and its control stand, and a part that opens.
Item {
    id: window
    width: 700
    height: 300

    AppLine {
        id: line
        width: 700
        title: "A setting"
        words: "What the setting does, in a sentence long enough to need more than one line beside a control that is wide, and then some more words after it."
        Rectangle { id: control; implicitWidth: 200; implicitHeight: 28 }
    }
    FoldLine {
        id: fold
        y: 200
        width: 600
        text: "Dark themes"
        aside: "Tern Dark"
        onClicked: open = !open
    }

    TestCase {
        name: "AppLine"
        when: windowShown

        function words(said) { return Array.prototype.find.call(line.children, (child) => child.text === said) }
        function test_theWordsStandBesideTheControl() {
            line.width = 700
            tryVerify(() => control.mapToItem(line, 0, 0).x === 500)
            const about = words(line.words)
            verify(about.width <= 484)
            // Both in the middle of the row, which holds them with 12 px over and under.
            fuzzyCompare(control.mapToItem(line, 0, 14).y, line.height / 2, 1)
            fuzzyCompare(about.y + about.height, line.height - 12, 1)
        }
        function test_inANarrowPageTheyRunUnderIt() {
            line.width = 400
            tryVerify(() => control.mapToItem(line, 0, 0).x === 200)
            const about = words(line.words)
            compare(about.width, 400)
            verify(about.y >= control.mapToItem(line, 0, 28).y)
            fuzzyCompare(about.y + about.height, line.height - 12, 1)
        }
        function test_aFoldOpensByThePointerAndTheKeys() {
            verify(!fold.open)
            verify(fold.height >= 44)
            mouseClick(fold)
            verify(fold.open)
            fold.forceActiveFocus()
            keyClick(Qt.Key_Return)
            verify(!fold.open)
        }
    }
}
