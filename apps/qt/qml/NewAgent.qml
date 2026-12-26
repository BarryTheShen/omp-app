import QtQuick
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A

// Makes an agent from its name and what it does; the rest (what wakes it, what it may use) is on its page (the web's
// `NewAgent.tsx`).
AppDialog {
    id: dialog
    /** The window's agents (`AgentState`). */
    required property var agents
    property string problem: ""
    property bool making: false
    signal made(string id)
    title: "New agent"
    description: "It does each job in a fresh chat and tells you about it in a thread. You give it jobs, or something wakes it: a time, an issue, a program."
    footerGap: 12
    onOpened: name.forceActiveFocus()
    // Closed at a click beside it, it opens again with what was typed.
    onClosed: problem = ""
    function clear() {
        name.clear()
        brief.clear()
    }
    function make() {
        if (making) return
        problem = A.newAgentLacks(name.text, brief.text)
        if (problem !== "") return
        making = true
        agents.make(name.text, brief.text, (id) => {
            dialog.making = false
            dialog.clear()
            dialog.close()
            dialog.made(id)
        }, (words) => {
            dialog.problem = words
            dialog.making = false
        })
    }
    NamedField {
        label: "Name"
        AppField {
            id: name
            Layout.fillWidth: true
            maximumLength: A.NAME_MAX
            placeholderText: "Issue keeper"
            Accessible.name: "Name"
            enters: makes
        }
    }
    NamedField {
        label: "What it does"
        hint: "How it does it, and what it must not do. Every job starts with this."
        AppArea {
            id: brief
            Layout.fillWidth: true
            Layout.minimumHeight: 6 * Theme.px(20) + 18
            most: A.BRIEF_MAX
            Accessible.name: "What it does"
        }
    }
    Problem { Layout.fillWidth: true; text: dialog.problem }
    footer: [
        AppButton { variant: "outline"; text: "Cancel"; onClicked: { dialog.clear(); dialog.close() } },
        AppButton { id: makes; text: "Make it"; enabled: !dialog.making; onClicked: dialog.make() }
    ]
}
