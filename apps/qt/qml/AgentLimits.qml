import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A

// An agent's model, and how much it may do: jobs a day, dollars in seven days (the web's `Limits` in `standing/MayUse.tsx`).
ColumnLayout {
    id: limits
    required property var agents
    required property var agent
    property string problem: ""
    property var models: []
    readonly property var choices: A.modelsToChoose(models, agent.model)
    spacing: 12

    readonly property string agentId: agent.id
    onAgentIdChanged: {
        problem = ""
        if (agentId !== "") agents.calls.call("A0.app", "usableModels", {}, (answer) => limits.models = answer.models, () => {})
    }
    function change(fields) {
        const id = agentId
        problem = ""
        agents.change((as) => A.withFields(as, fields), (words) => { if (limits.agentId === id) limits.problem = words })
    }

    NamedField {
        label: "Model"
        AppSelect {
            id: model
            readonly property int chosen: limits.choices.findIndex((each) => each.value === limits.agent.model)
            Layout.fillWidth: true
            Layout.maximumWidth: 384
            large: true
            Accessible.name: "Model"
            model: limits.choices
            textRole: "label"
            currentIndex: chosen
            onActivated: (index) => {
                limits.change({ model: limits.choices[index].value })
                currentIndex = Qt.binding(() => model.chosen)
            }
        }
    }
    Repeater {
        model: ["jobsADay", "dollarsAWeek"]
        delegate: NamedField {
            id: number
            required property string modelData
            readonly property string value: limits.agent[modelData] === null ? "" : String(limits.agent[modelData])
            readonly property string agentId: limits.agentId
            property string refused: ""
            /** What the field was given last, and of which agent. */
            property string shown: ""
            property string whose: ""
            label: A.LIMITS[modelData].label
            hint: A.LIMITS[modelData].hint
            // What is being typed stays.
            onValueChanged: if (field.text === shown) show()
            // What was typed for the agent before is that one's still: Alt+← left it without leaving the field.
            onAgentIdChanged: {
                const taken = field.text.trim() === shown ? {} : A.limitOf(modelData, field.text)
                // Once the page is the other agent's: a change to it on the way there is one that Qt takes for a loop.
                if (taken.fields !== undefined) Qt.callLater((agents, agent) =>
                    agents.change((as) => A.withFields(as, taken.fields), () => {}, undefined, agent), limits.agents, whose)
                show()
            }
            function show() {
                refused = ""
                shown = value
                whose = agentId
                field.text = value
            }
            // Taken when Enter is pressed or the field is left.
            function take() {
                if (field.text.trim() === value) return show()
                const taken = A.limitOf(modelData, field.text)
                refused = taken.refused ?? ""
                if (taken.fields === undefined) return
                limits.change(taken.fields)
                show()
            }
            AppField {
                id: field
                Layout.preferredWidth: 128
                Accessible.name: number.label
                inputMethodHints: Qt.ImhFormattedNumbersOnly
                Component.onCompleted: number.show()
                onEditingFinished: number.take()
            }
            Problem { Layout.fillWidth: true; text: number.refused }
        }
    }
    Problem { Layout.fillWidth: true; text: limits.problem }
}
