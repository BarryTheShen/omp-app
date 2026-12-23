import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The settings a chat proposes (`proposal.mjs`): its code block, and Review these settings under it, which opens the
// setup's plan of changes. Nothing is written before Apply there.
ColumnLayout {
    id: proposal
    property string code: ""
    property var owner: null
    spacing: 6
    CodeBlock {
        Layout.fillWidth: true
        code: proposal.code
        language: "json"
        session: proposal.owner !== null ? proposal.owner.session : null
    }
    AppButton {
        Layout.bottomMargin: 2
        size: "sm"
        text: "Review these settings"
        onClicked: if (proposal.owner !== null && proposal.owner.setupWanted) proposal.owner.setupWanted(proposal.code)
    }
}
