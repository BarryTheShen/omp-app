import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A
import "pressed.mjs" as Pressed

// Settings → App → Agents, as the web's `AgentsSection.tsx`: how many jobs of all agents work at once. A server without
// agents has none to say.
ColumnLayout {
    id: section
    readonly property var listed: session.agents === "" ? null : JSON.parse(session.agents)
    readonly property var pressed: Pressed.pressesOf(session.presses, "jobs at once")
    /** What the server said to the last press, until its own news has it. */
    property var answered: null
    readonly property int atWork: pressed.length > 0 ? pressed[pressed.length - 1].makes.atWork : answered ?? listed?.atWork ?? 1
    property string problem: ""
    readonly property PortCalls calls: PortCalls {}
    onListedChanged: answered = null
    function set(next) {
        problem = ""
        calls.press({ kind: "jobs at once", on: "", makes: { atWork: next }, steps: [["A0.agents", "setAtWork", { atWork: next }]] },
            () => section.answered = next,
            (words) => section.problem = "It was not saved: " + words)
    }

    readonly property bool shows: listed !== null
    spacing: 0
    Label {
        Layout.topMargin: 24
        text: "Agents"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    AppLine {
        title: "Jobs at work at once"
        ruled: true
        words: "Of all agents together. Further jobs wait for their turn; one that asks you something holds no place. What an agent may do in a day and spend in a week stands on its own page."
        SettingRow.Picker {
            id: picker
            implicitWidth: 80
            Accessible.name: "Jobs at work at once"
            model: A.AT_WORK_MAX
            currentIndex: section.atWork - 1
            onActivated: (index) => {
                section.set(index + 1)
                currentIndex = Qt.binding(() => section.atWork - 1)
            }
            displayText: String(currentIndex + 1)
        }
    }
    Problem { Layout.fillWidth: true; Layout.bottomMargin: 8; text: section.problem }
}
