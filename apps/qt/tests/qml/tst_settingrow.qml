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
            window.entries = {}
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

        /** The first shown part of this accessible name. */
        function named(name) { return part((item) => item.Accessible.name === name && item.Accessible.role !== Accessible.StaticText) }
        function saves() { return window.writes.map((each) => JSON.parse(each).value) }

        function test_aTablesRowsAreTypedOneByOneAndSavedTogether() {
            shown({ key: "tools.approval", type: "record" }, { bash: "prompt" })
            window.entries = { "tools.approval": { value: { bash: "prompt" }, source: "global" } }
            compare(named("Tool, row 1").text, "bash")
            compare(named("What it may do, row 1").displayText, "Ask")
            verify(button("Save") === null)
            button("Add").clicked()
            const name = named("Tool, row 2")
            name.forceActiveFocus()
            for (const letter of "edit") keyClick(letter)
            // The field typed in is the same one from letter to letter.
            compare(name.text, "edit")
            verify(name.activeFocus)
            named("What it may do, row 2").activated(2)
            compare(window.writes.length, 0)
            button("Save").clicked()
            compare(saves()[0], { bash: "prompt", edit: "deny" })
            // Refused, they stay as typed, with Save beside them.
            row.problem = "Could not save it."
            compare(named("Tool, row 2").text, "edit")
            button("Save").clicked()
            window.entries = { "tools.approval": { value: { bash: "prompt", edit: "deny" }, source: "global" } }
            row.saved = true
            verify(button("Save") === null)
            compare(named("What it may do, row 2").displayText, "Block")
            named("Take bash out").clicked()
            compare(named("Tool, row 1").text, "edit")
            button("Cancel").clicked()
            compare(named("Tool, row 1").text, "bash")
        }

        function test_aRowOmpWouldNotReadIsSaidAndNotSaved() {
            shown({ key: "retry.fallbackChains", type: "record" }, undefined)
            button("Add").clicked()
            const models = named("Goes on with, in this order, one a line, row 1")
            models.forceActiveFocus()
            models.text = "a/b\nc/d"
            button("Save").clicked()
            compare(window.writes.length, 0)
            verify(part((item) => item.text === "Type the role or model of “a/b”.") !== null)
            const name = named("Role or model, row 1")
            name.forceActiveFocus()
            for (const letter of "default") keyClick(letter)
            compare(models.text, "a/b\nc/d")
            button("Save").clicked()
            compare(saves()[0], { default: ["a/b", "c/d"] })
        }

        function test_aTableOfWhatItsRowsCannotShowIsJson() {
            window.def = { key: "tools.approval", type: "record", label: "One", description: "Words." }
            window.entries = { "tools.approval": { value: { bash: { ask: true } }, source: "global" } }
            verify(/"ask": true/.test(field(row).text))
        }

        function test_aNarrowTablesValueStandsUnderItsName() {
            window.def = { key: "tools.approval", type: "record", label: "One", description: "Words." }
            window.entries = { "tools.approval": { value: { bash: "deny" }, source: "global" } }
            row.width = 400
            const name = named("Tool, row 1")
            const says = named("What it may do, row 1")
            tryVerify(() => says.mapToItem(row, 0, 0).y > name.mapToItem(row, 0, name.height).y)
            row.width = 600
        }

        function test_aLongListShowsWhatIsInUse() {
            const places = Array.from({ length: 20 }, (one, at) => ({ value: "p" + at, label: "Place " + at }))
            const checks = (from) => Array.from(from.children).reduce((all, child) =>
                all.concat(child.toggled !== undefined && /^Place/.test(child.Accessible.name) ? [child.Accessible.name] : checks(child)), [])
            window.def = { key: "places", type: "array", label: "Places", description: "Words.", ordered: true, choices: places }
            window.entries = { places: { value: ["p7", "p3"], source: "global", writable: true } }
            tryVerify(() => button("Show 18 more") !== null)
            compare(checks(row).length, 2)
            waitForRendering(row)
            mouseClick(button("Show 18 more"))
            tryVerify(() => button("Show 18 more") === null)
            tryVerify(() => checks(row).length === 20)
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
