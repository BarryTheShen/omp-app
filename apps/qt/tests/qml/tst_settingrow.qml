import QtQuick
import QtTest

// `SettingRow`: what is typed in a field stays until the server has it, whatever it says meanwhile.
Item {
    id: window
    width: 600
    height: 400
    property var entries: ({})
    property var def: ({ key: "list", type: "array", label: "The list", description: "Words." })
    property var writes: []

    SettingRow {
        id: row
        width: 600
        def: window.def
        entries: window.entries
        fileLayer: "global"
        onWrite: (key, value) => {
            problem = ""
            saved = false
            window.writes = window.writes.concat([value])
        }
    }
    Item { id: elsewhere; focus: true }

    TestCase {
        name: "SettingRow"
        when: windowShown

        function field(from) {
            for (const child of from.children) {
                if (child.echoMode !== undefined || child.wrapMode !== undefined && child.cursorPosition !== undefined) if (child.visible) return child
                const found = field(child)
                if (found) return found
            }
            return null
        }
        /** A button by its words. */
        function button(words, from) {
            for (const child of (from ?? row).children) {
                if (child.clicked !== undefined && child.text === words && child.visible) return child
                const found = button(words, child)
                if (found) return found
            }
            return null
        }
        /** The file holds this value now. */
        function holds(value) { window.entries = { list: { value: value, source: "global" }, word: { value: value, source: "global" } } }
        function init() {
            row.problem = ""
            row.saved = false
            window.writes = []
            window.def = { key: "list", type: "array", label: "The list", description: "Words." }
        }

        /** The first shown part of a kind: what `is` says yes to. */
        function part(is, from) {
            for (const child of (from ?? row).children) {
                if (child.visible && is(child)) return child
                const found = part(is, child)
                if (found) return found
            }
            return null
        }
        function shown(def, value) {
            window.def = Object.assign({ key: "one", label: "One", description: "Words." }, def)
            window.entries = value === undefined ? {} : { one: { value: value, source: "global" } }
        }

        function test_aSettingOnOrOffInWordsIsASwitchThatSavesThem() {
            shown({ type: "enum", values: ["off", "on"] }, "on")
            const toggle = part((item) => item.toggled !== undefined && item.checked !== undefined)
            verify(toggle.checked)
            mouseClick(toggle)
            compare(JSON.parse(window.writes[0]).value, "off")
        }

        function test_ompsOwnMinusOneIsItsChoiceDefault() {
            const choices = ["default", "10", "20", "30", "40", "50", "60"].map((value) => ({ value: value, label: value === "default" ? "Default" : value + "%" }))
            shown({ type: "number", choices: choices }, 50)
            const menu = part((item) => item.displayText !== undefined)
            compare(menu.displayText, "50%")
            menu.activated(0)
            compare(JSON.parse(window.writes[0]).value, -1)
            window.entries = { one: { value: -1, source: "global" } }
            compare(menu.displayText, "Default")
            window.entries = {}
            compare(menu.displayText, "Not set")
        }

        function test_aFieldGoesUnderTheWordsInANarrowPage() {
            shown({ type: "string" }, "")
            const text = field(row)
            verify(text.mapToItem(row, 0, 0).x > 300)
            row.width = 400
            tryVerify(() => text.mapToItem(row, 0, 0).x < 20)
            const words = part((item) => item.text === "Words.")
            verify(text.mapToItem(row, 0, 0).y > words.mapToItem(row, 0, words.height).y)
            row.width = 600
        }

        function test_terminalOnlyIsSaidAmongASearchsFinds() {
            shown({ type: "string", terminalOnly: true }, "")
            verify(part((item) => /Terminal only/.test(item.text ?? "")) === null)
            row.found = true
            verify(part((item) => /Terminal only/.test(item.text ?? "")) !== null)
            row.found = false
        }

        function test_aRefusedListStays() {
            holds(["one"])
            const list = field(row)
            compare(list.text, "one")
            list.forceActiveFocus()
            list.text = "one\ntwo"
            elsewhere.forceActiveFocus()
            compare(window.writes.length, 1)
            row.problem = "Could not save it."
            // Another device changed it meanwhile.
            holds(["three"])
            compare(list.text, "one\ntwo")
            // Left again, it is tried once more; saved, the field shows what the file holds.
            list.forceActiveFocus()
            elsewhere.forceActiveFocus()
            compare(window.writes.length, 2)
            holds(["one", "two"])
            row.saved = true
            compare(list.text, "one\ntwo")
            holds(["four"])
            compare(list.text, "four")
        }

        function test_resetTakesWhatIsTypedAlong() {
            holds(["one"])
            const list = field(row)
            list.text = "typed"
            button("Reset").clicked()
            compare(list.text, "one")
            compare(window.writes[window.writes.length - 1], "unset")
        }

        function test_aKeysFieldClosesOnceItIsSaved() {
            window.def = { key: "key", type: "string", label: "The key", description: "", secret: true }
            button("Set").clicked()
            const key = field(row)
            key.text = "a-key"
            button("Save").clicked()
            verify(button("Saving…") !== null)
            row.problem = "Could not save it."
            verify(button("Save") !== null)
            compare(key.text, "a-key")
            button("Save").clicked()
            row.saved = true
            verify(button("Set") !== null)
        }
    }
}
