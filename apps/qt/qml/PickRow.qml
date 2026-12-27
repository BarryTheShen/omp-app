import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// One choice as the web's rows of a `Checkbox` or a `RadioGroupItem`: its mark, then its words (`ChoiceWords`). The whole
// row is its target.
AbstractButton {
    id: pick
    /** Several may be chosen: a tick box; else a ring. */
    property bool several: false
    property bool on: false
    property string label: ""
    property alias why: words.why
    property alias detail: words.detail
    property alias recommended: words.recommended
    focusPolicy: Qt.TabFocus
    Accessible.role: several ? Accessible.CheckBox : Accessible.RadioButton
    Accessible.name: label
    Accessible.checked: on
    contentItem: RowLayout {
        spacing: 10
        CheckMark { visible: pick.several; Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; ticked: pick.on; keyed: pick.visualFocus }
        RadioMark { visible: !pick.several; Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; chosen: pick.on; keyed: pick.visualFocus }
        ChoiceWords { id: words; Layout.fillWidth: true; label: pick.label }
    }
}
