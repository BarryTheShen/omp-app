import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "inchat.mjs" as InChat

Rectangle {
    id: card
    required property var session
    required property var proposal
    /** The plan read: the call that put it up, as omp puts a changed one up in the same file. */
    property string readPlan: ""
    /** Approve is on its way: a second press would approve it twice. */
    property bool approving: false
    function approve() {
        approving = true
        session.approvePlan(proposal.planFilePath, proposal.title)
    }
    Connections {
        target: card.session
        function onPlanProblemChanged() { if (card.session.planProblem !== "") card.approving = false }
    }
    function loadPlan() {
        const path = proposal ? proposal.planFilePath : ""
        if (path === "") {
            readPlan = ""
            return
        }
        const plan = (proposal.call ?? "") + " " + path
        if (plan === readPlan) return
        readPlan = plan
        session.readPlan(path)
    }
    Layout.fillWidth: true
    implicitHeight: content.implicitHeight + 24
    radius: Theme.radius(10)
    color: Theme.card
    border.color: Theme.l3
    Accessible.role: Accessible.Dialog
    Accessible.name: "Plan ready for review"
    ColumnLayout {
        id: content
        anchors.fill: parent
        anchors.margins: 12
        spacing: 8
        Label { text: "Plan ready for review"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium }
        Label { Layout.fillWidth: true; text: card.proposal ? InChat.planName(card.proposal.title) : ""; color: Theme.t2; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
        Label { visible: card.session.planContent === "" && card.session.planProblem === ""; text: "Reading the plan…"; color: Theme.t3; font.pixelSize: Theme.body; WaitProbe { name: "plan: its text"; screen: "chat"; waiting: card.session.planContent === "" && card.session.planProblem === "" } }
        ScrollView {
            id: planScroll
            readonly property Item wheel: SmoothScroll { parent: planScroll; anchors.fill: parent; z: 10; flickable: planScroll.contentItem as Flickable }
            visible: card.session.planContent !== ""
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(220, planText.implicitHeight)
            clip: true
            Accessible.name: "The plan"
            MarkdownText { id: planText; width: parent.width; markdown: card.session.planContent; color: Theme.t1; fontSize: Theme.body }
        }
        Label { visible: card.session.planProblem !== ""; Layout.fillWidth: true; text: card.session.planProblem; color: Theme.bad; font.pixelSize: Theme.px(12); wrapMode: Text.Wrap }
        RowLayout {
            Layout.alignment: Qt.AlignRight
            spacing: 8
            PanelButton { text: "Read all"; visible: planText.implicitHeight > 220; onClicked: fullPlan.open() }
            PanelButton { text: "Keep planning"; outlined: true; onClicked: card.session.clearProposal() }
            PanelButton { text: "Approve"; enabled: card.session.planContent !== "" && !card.approving; onClicked: card.approve() }
        }
    }
    Component.onCompleted: loadPlan()
    onProposalChanged: {
        approving = false
        if (proposal.planFilePath === "") fullPlan.close()
        loadPlan()
    }
    Popup {
        id: fullPlan
        focus: true
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(900, parent.width - 32)
        height: Math.min(680, parent.height - 32)
        modal: true
        Overlay.modal: Scrim {}
        padding: 16
        background: PopSurface {}
        contentItem: ColumnLayout {
            spacing: 8
            DialogTitle { Layout.fillWidth: true; text: card.proposal ? InChat.planName(card.proposal.title) : "" }
            Label { text: "Plan ready for review"; color: Theme.t2; font.pixelSize: Theme.body }
            ScrollView {
                id: wholeScroll
                readonly property Item wheel: SmoothScroll { parent: wholeScroll; anchors.fill: parent; z: 10; flickable: wholeScroll.contentItem as Flickable }
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                MarkdownText { width: parent.width; markdown: card.session.planContent; color: Theme.t1; fontSize: Theme.body }
            }
            Label { visible: card.session.planProblem !== ""; Layout.fillWidth: true; text: card.session.planProblem; color: Theme.bad; font.pixelSize: Theme.px(12); wrapMode: Text.Wrap }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                PanelButton { text: "Keep planning"; outlined: true; onClicked: card.session.clearProposal() }
                PanelButton { text: "Approve"; enabled: card.session.planContent !== "" && !card.approving; onClicked: card.approve() }
            }
        }
    }
}
