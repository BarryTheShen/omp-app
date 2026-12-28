import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// Group tool calls (`py-3`), the last of the look: a line under it.
LookPart {
    id: tools
    objectName: "group-tools"
    AppLine {
        title: "Group tool calls"
        words: "Two or more tool calls in a row show as one line, with the short lines written between them (“Checking the queue:”): what it is doing, and how many calls. Click it to see each call."
        ruled: true
        AppSwitch {
            checked: tools.look.groupTools !== false
            Accessible.name: "Group tool calls"
            onToggled: tools.change({ groupTools: checked })
        }
    }
}
