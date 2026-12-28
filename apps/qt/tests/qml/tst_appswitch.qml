import QtQuick
import QtTest

// `AppSwitch`: pressed, it shows the new value; not saved, it shows the kept one again.
Item {
    id: window
    width: 100
    height: 100
    property bool kept: false
    property bool saving: false
    AppSwitch { id: control; on: window.kept; enabled: !window.saving }
    AppSwitch { id: local; y: 40; checked: window.kept }

    TestCase {
        name: "AppSwitch"
        when: windowShown
        function init() { window.kept = false; window.saving = false; control.follow() }

        function test_notSavedItGoesBack() {
            mouseClick(control)
            verify(control.checked)
            control.follow()
            verify(!control.checked)
            window.kept = true
            verify(control.checked)
        }
        function test_afterTheSaveItShowsWhatIsKept() {
            mouseClick(control)
            window.saving = true
            verify(control.checked)
            window.saving = false
            verify(!control.checked)
            mouseClick(control)
            window.saving = true
            window.kept = true
            window.saving = false
            verify(control.checked)
        }
        function test_oneThatSetsSomethingHereStays() {
            mouseClick(local)
            local.follow()
            verify(local.checked)
        }
    }
}
