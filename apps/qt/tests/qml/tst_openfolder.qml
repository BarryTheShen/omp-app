import QtQuick
import QtTest

// `OpenFolder`: the folders to walk through, and what Open opens.
Item {
    id: window
    width: 700
    height: 700
    readonly property var folders: ({ "/home/me/code": ["app", "app-web", ".git"], "/home/me": ["code", "music"], "/home/me/code/app": [] })
    property var chosen: []

    // A server that answers at once.
    QtObject {
        id: session
        property var asked: []
        property bool refuses: false
        signal portAnswered(string tag, bool failed, string answer)
        function keptAnswer() { return "" }
        function portCall(tag, port, method, args) {
            asked = asked.concat([method])
            const folder = JSON.parse(args).folder
            if (method === "read") portAnswered(tag, refuses, refuses ? "No such folder." : "{}")
            else portAnswered(tag, false, JSON.stringify({ entries: (window.folders[folder] ?? []).map((name) => ({ name: name, kind: "directory" })).concat([{ name: "a.txt", kind: "file" }]) }))
        }
    }
    OpenFolder { id: dialog; home: "/home/me"; start: "/home/me/code"; onChosen: (folder) => window.chosen = window.chosen.concat([folder]) }

    TestCase {
        name: "OpenFolder"
        when: windowShown

        function under(item, is) {
            for (const child of item.children) {
                if (child.visible && is(child)) return child
                const found = under(child, is)
                if (found !== null) return found
            }
            return null
        }
        function named(name) { return under(dialog.contentItem, (item) => item.clicked !== undefined && (item.text === name || item.Accessible.name === name)) }
        function rows() {
            const list = under(dialog.contentItem, (item) => item.delegate !== undefined && item.footer !== undefined)
            return list.model
        }
        function init() {
            window.chosen = []
            session.refuses = false
            dialog.open()
            tryVerify(() => dialog.opened)
        }
        function cleanup() {
            dialog.close()
            tryVerify(() => !dialog.visible)
        }

        function test_theFoldersOfTheOneShownAndTheWayThroughThem() {
            compare(rows(), ["", "app", "app-web", ".git"])
            verify(named("Open code") !== null)
            named("The folder above").clicked()
            compare(rows(), ["", "code", "music"])
            verify(named("Open ~") !== null)
            named("code").clicked()
            tryVerify(() => named("app") !== null)
            named("app").clicked()
            verify(under(dialog.contentItem, (item) => item.text === "No folders in it.") !== null)
            // The way there, each a step back.
            named("~").clicked()
            compare(rows(), ["", "code", "music"])
        }

        function test_whatIsTypedFiltersThemAndEnterOpensTheOnlyOne() {
            for (const letter of "WEB") keyClick(letter)
            compare(rows(), ["", "app-web"])
            keyClick(Qt.Key_Return)
            compare(window.chosen, ["/home/me/code/app-web"])
            tryVerify(() => !dialog.opened)
        }

        function test_aRefusedFolderIsSaidAndTheDialogStays() {
            session.refuses = true
            for (const letter of "/srv/x") keyClick(letter)
            keyClick(Qt.Key_Return)
            verify(under(dialog.contentItem, (item) => item.text === "No such folder.") !== null)
            compare(window.chosen, [])
            verify(dialog.opened)
        }
    }
}
