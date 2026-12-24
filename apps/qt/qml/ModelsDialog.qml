import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "hub.mjs" as H

// The Models dialog (omp's Alt+M), as the web's `ModelHub.tsx`: every role omp has (default, slow, smol, …, then the
// other kinds of model) with the model it resolves to and its thinking level; a role picked shows the models it takes,
// a click gives it one (Default also switches this chat), its levels and Clear role go back to omp's auto-selection;
// Project or Global says where it is kept. All through the open chat (`session.hostRequest`): omp's own hub reads and
// writes them. The hub's logic is `hub.mjs`.
Popup {
    id: hubDialog
    objectName: "model-hub"
    property var hub: null
    property string problem: ""
    /** The session of the chat it is for: the one you are in as it opens. */
    required property var session
    property string picked: "default"
    property string query: ""
    property string scope: "project"
    property var statusLines: []
    property bool pending: false
    // Roles (each role's model) or Models (omp's lists of models, a host since its Models view).
    property string view: "roles"
    // A role named with "New role…" that omp does not list yet: its first model creates it.
    property string created: ""
    // The name typed for "Save as…", or null while the field is closed.
    property var presetName: null
    // The compaction limit's field: its text (null while closed), omp's line for the text asked last, a warning still
    // to accept (a limit that opens the model's larger window), and the last refusal.
    property var compactText: null
    property string previewAsked: ""
    property var compactPreview: null
    property var compactWarning: null
    property string compactError: ""

    /** Opens it, at `role` when one is given (the model menu's "Roles and models…" names the chat's role). */
    function show(role) {
        if (role !== undefined && role !== "") {
            picked = role
            view = "roles"
        }
        problem = ""
        statusLines = []
        query = ""
        open()
        session.hostRequest("hub:read", "get_model_hub", "{}")
    }
    function keyOf(model) {
        return model.provider + "/" + model.modelId
    }
    readonly property var listedRole: hub === null ? undefined : hub.roles.find((each) => each.role === picked)
    readonly property var pickedRole: hub === null ? undefined : listedRole !== undefined ? listedRole
        : created !== "" && created === picked
            ? { role: created, tag: null, name: created, section: "chat", value: null, provenance: "default", model: null,
                thinkingLevel: null, autoSelected: false, fallbacks: [] }
            : hub.roles[0]
    // A new role takes the chat models, as Default does (omp's `acceptsChat`).
    readonly property var models: hub === null || pickedRole === undefined ? []
        : H.modelsFor(hub, listedRole === undefined ? "default" : pickedRole.role, query)
    // The role's model of its own (not omp's auto-selection), as the hub lists it: its levels are the role's to set.
    readonly property var own: pickedRole === undefined || pickedRole.autoSelected || pickedRole.model === null ? undefined
        : hub.models.find((each) => keyOf(each) === keyOf(pickedRole.model))
    // The role's model as the hub lists it, with where it compacts (auto-selected or not, as the web's).
    readonly property var roleEntry: hub === null || pickedRole === undefined || pickedRole.model === null ? undefined
        : hub.models.find((each) => keyOf(each) === keyOf(pickedRole.model))
    readonly property string roleEntryKey: roleEntry === undefined ? "" : keyOf(roleEntry)
    onRoleEntryKeyChanged: closeCompaction()
    // The Web search role shows its engines instead of the usual role page (when the chat's omp lists them).
    readonly property bool searchShown: searchLoader.item !== null && !searchLoader.item.generic
    readonly property bool compactConfirming: compactWarning !== null && compactWarning.value === compactText
    readonly property var roleRows: {
        if (hub === null) return []
        const rows = []
        for (const group of H.roleGroups(hub)) {
            rows.push({ kind: "title", text: group.title })
            for (const role of group.roles) rows.push({ kind: "role", role: role })
        }
        return rows
    }

    function scoped(params) {
        if (hub !== null && hub.storage === "project") params.scope = scope
        return params
    }
    function run(tag, method, params) {
        if (pending) return
        pending = true
        problem = ""
        session.hostRequest(tag, method, JSON.stringify(params))
    }
    /** Gives a role this model, keeping its level where the model can apply it (omp's rule), or the level given. */
    function assignTo(role, model, level) {
        run("hub:assign", "assign_model_role", scoped({
            provider: model.provider,
            modelId: model.modelId,
            role: role.role,
            thinkingLevel: level === undefined ? H.assignLevel(role, model) : level,
        }))
    }
    /** Gives the picked role this model. */
    function assign(model, level) {
        if (pickedRole !== undefined) assignTo(pickedRole, model, level)
    }
    function clearRole(role) {
        run("hub:clear", "clear_model_role", scoped({ role: role.role }))
    }
    function clear() {
        if (pickedRole !== undefined && pickedRole.value !== null) clearRole(pickedRole)
    }
    /** Saves, switches to or deletes one of omp's model presets (`save`, `apply`, `delete`), or leaves the chat's (`clear`). */
    function preset(action, name) {
        if (action === "clear") run("hub:preset", "apply_model_preset", { name: null })
        else run("hub:preset", action + "_model_preset", { name: name })
    }
    function closeCompaction() {
        compactText = null
        compactPreview = null
        compactWarning = null
        compactError = ""
    }
    function openCompaction() {
        if (roleEntry === undefined || roleEntry.compaction === undefined || roleEntry.kind === "search" || pending) return
        compactText = roleEntry.compaction.draft === null ? "" : roleEntry.compaction.draft
        compactField.forceActiveFocus()
    }
    function saveCompaction() {
        if (compactText === null || pending) return
        run("hub:compaction", "set_compaction_point", {
            provider: roleEntry.provider,
            modelId: roleEntry.modelId,
            input: compactText,
            confirmed: compactConfirming,
        })
    }
    function setFallbacks(chain) {
        run("hub:fallbacks", "set_role_fallbacks", { role: pickedRole.role, chain: chain })
    }
    function pick(role) {
        picked = role.role
        query = ""
    }
    function step(by) {
        const roles = roleRows.filter((row) => row.kind === "role").map((row) => row.role)
        const at = roles.findIndex((each) => each.role === (pickedRole === undefined ? "" : pickedRole.role))
        const next = roles[Math.max(0, Math.min(roles.length - 1, at + by))]
        if (next !== undefined) pick(next)
    }
    Connections {
        target: session
        function onHostAnswered(tag, failed, answer) {
            if (!tag.startsWith("hub:")) return
            if (tag === "hub:read") {
                if (failed) hubDialog.problem = answer
                else hubDialog.hub = JSON.parse(answer)
                return
            }
            if (tag === "hub:preview") {
                hubDialog.compactPreview = { value: hubDialog.previewAsked, line: failed ? null : JSON.parse(answer).preview }
                return
            }
            hubDialog.pending = false
            if (tag === "hub:compaction") {
                if (failed) {
                    hubDialog.compactWarning = null
                    hubDialog.compactError = answer
                    return
                }
                const saved = JSON.parse(answer)
                if (saved.kind === "confirm") {
                    hubDialog.compactError = ""
                    hubDialog.compactWarning = { value: hubDialog.compactText, message: saved.message }
                    return
                }
                hubDialog.closeCompaction()
                hubDialog.statusLines = [saved.status]
                session.hostRequest("hub:read", "get_model_hub", "{}")
                return
            }
            if (failed) {
                hubDialog.problem = answer
                return
            }
            const result = JSON.parse(answer)
            if (tag === "hub:fallbacks") hubDialog.statusLines = [result.status]
            else if (tag === "hub:assign") hubDialog.statusLines = result.applied ? [result.status] : []
            else if (tag === "hub:preset") hubDialog.statusLines = [result.status]
            else if (tag === "hub:clear")
                hubDialog.statusLines = result.switchedTo === null || result.switchedTo === undefined
                    ? [result.status] : [result.status, "Default model: " + result.switchedTo]
            session.hostRequest("hub:read", "get_model_hub", "{}")
        }
    }

    modal: true
    focus: true
    parent: Overlay.overlay
    anchors.centerIn: Overlay.overlay
    width: Math.min(960, Overlay.overlay.width - 32)
    height: Math.min(680, Overlay.overlay.height - 32)
    padding: 0
    closePolicy: Popup.CloseOnPressOutside
    background: PopSurface {}
    Overlay.modal: Scrim {}
    onOpened: rolesList.forceActiveFocus()

    // omp's Esc ladder: an open name field closes first, then a search is cleared, then the dialog closes (Alt+M,
    // which opened it, closes it too: main.qml).
    Shortcut {
        enabled: hubDialog.opened
        sequence: "Escape"
        onActivated: {
            if (hubDialog.compactText !== null) hubDialog.closeCompaction()
            else if (hubDialog.presetName !== null) hubDialog.presetName = null
            else if (newRoleBox.typed !== null) newRoleBox.typed = null
            else if (hubDialog.query !== "") hubDialog.query = ""
            else hubDialog.close()
        }
    }

    contentItem: ColumnLayout {
        spacing: 0
        // The header: its title and what it does.
        RowLayout {
            Layout.fillWidth: true
            Layout.margins: 12
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            spacing: 12
            Label { text: "Models"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.DemiBold; Accessible.role: Accessible.Heading }
            Label {
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                text: "Which model each of omp's roles uses; giving Default a model also switches this chat."
                color: Theme.t3
                font.pixelSize: Theme.small
                elide: Text.ElideRight
            }
            // A host before the Models view sends no providers: the roles alone.
            Row {
                visible: hubDialog.hub !== null && hubDialog.hub.providers !== undefined
                spacing: 8
                Accessible.role: Accessible.Grouping
                Accessible.name: "View"
                Repeater {
                    model: [{ id: "roles", label: "Roles" }, { id: "models", label: "Models" }]
                    delegate: AppToggle {
                        required property var modelData
                        text: modelData.label
                        picked: hubDialog.view === modelData.id
                        onClicked: {
                            hubDialog.view = modelData.id
                            hubDialog.query = ""
                            if (modelData.id === "models") hubBrowser.focusLists()
                            else rolesList.forceActiveFocus()
                        }
                    }
                }
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // omp's model presets: the one the chat is on (omp 19.6.1; older hosts: the one the roles match), a switch to
        // another or to none, Save as… and Delete.
        Flow {
            objectName: "model-presets"
            visible: hubDialog.hub !== null && hubDialog.hub.presets !== undefined
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            spacing: 8
            Accessible.role: Accessible.Grouping
            Accessible.name: "Presets"
            readonly property var presets: hubDialog.hub === null || hubDialog.hub.presets === undefined ? { names: [], active: null } : hubDialog.hub.presets
            /** omp 19.6.1 names the preset the chat is on; an older host only the one its roles match. */
            readonly property bool byName: presets.current !== undefined
            readonly property var on: byName ? presets.current : presets.active
            Label { height: 32; verticalAlignment: Text.AlignVCenter; text: "Preset"; color: Theme.t3; font.pixelSize: Theme.small }
            SettingRow.Picker {
                id: presetPick
                large: true
                implicitWidth: Math.min(192, implicitContentWidth + 37)
                enabled: !hubDialog.pending && parent.presets.names.length > 0
                model: parent.byName && parent.on !== null ? parent.presets.names.concat(["No preset"]) : parent.presets.names
                // A ComboBox sets its own index when its model changes, which drops a binding on `currentIndex`: the
                // index is set again from the preset in use whenever either changes.
                readonly property int wanted: parent.on === null || parent.on === undefined ? -1 : parent.presets.names.indexOf(parent.on)
                onWantedChanged: currentIndex = wanted
                onModelChanged: currentIndex = wanted
                displayText: parent.on === null || parent.on === undefined
                    ? (parent.presets.names.length === 0 ? "No presets yet" : parent.byName ? "No preset" : "None matches")
                    : (parent.presets.edited === true ? parent.on + " (changed)" : parent.on)
                Accessible.name: "Preset"
                onActivated: (index) => {
                    if (index === parent.presets.names.length) hubDialog.preset("clear", "")
                    else hubDialog.preset("apply", parent.presets.names[index])
                }
            }
            SettingRow.Plain {
                implicitHeight: 32
                topInset: 2
                bottomInset: 2
                visible: hubDialog.presetName === null
                outlined: true
                enabled: !hubDialog.pending
                text: "Save as…"
                onClicked: {
                    hubDialog.presetName = ""
                    presetField.forceActiveFocus()
                }
            }
            SettingRow.Field {
                id: presetField
                visible: hubDialog.presetName !== null
                implicitWidth: 128
                placeholderText: "name"
                text: hubDialog.presetName === null ? "" : hubDialog.presetName
                Accessible.name: "Preset name"
                onTextEdited: hubDialog.presetName = text
                onAccepted: presetSave.clicked()
            }
            SettingRow.Plain {
                implicitHeight: 32
                topInset: 2
                bottomInset: 2
                id: presetSave
                visible: hubDialog.presetName !== null
                filled: true
                enabled: !hubDialog.pending && hubDialog.presetName !== null && H.ompName(hubDialog.presetName)
                text: "Save"
                onClicked: {
                    if (!enabled) return
                    hubDialog.preset("save", hubDialog.presetName)
                    hubDialog.presetName = null
                }
            }
            // Switching to the preset the chat is on drops the chat's own changes, as omp's `/modelpreset switch` does.
            SettingRow.Plain {
                implicitHeight: 32
                topInset: 2
                bottomInset: 2
                visible: parent.byName && parent.on !== null && parent.on !== undefined && parent.presets.edited === true
                outlined: true
                enabled: !hubDialog.pending
                text: "Undo changes"
                onClicked: hubDialog.preset("apply", parent.on)
            }
            SettingRow.Plain {
                implicitHeight: 32
                topInset: 2
                bottomInset: 2
                visible: parent.on !== null && parent.on !== undefined
                enabled: !hubDialog.pending
                text: "Delete " + parent.on
                onClicked: hubDialog.preset("delete", parent.on)
            }
            Label {
                visible: hubDialog.presetName !== null && hubDialog.presetName !== "" && !H.ompName(hubDialog.presetName)
                width: parent.width
                text: "A preset's name is a letter, then letters, digits, - or _."
                color: Theme.bad
                font.pixelSize: Theme.small
            }
        }
        // Where role changes go while the chat is on a preset: under the row, not in the Flow, whose width a full-width
        // wrapping label would feed back into (a polish loop that broke the whole dialog's layout).
        Label {
            readonly property var presetRow: presetPick.parent
            visible: presetRow.visible && presetRow.byName && presetRow.on !== null && presetRow.on !== undefined
            Layout.fillWidth: true
            Layout.leftMargin: 14
            Layout.rightMargin: 14
            Layout.bottomMargin: 8
            wrapMode: Text.Wrap
            text: presetRow.presets.edited === true
                ? "This chat changed " + presetRow.on + "'s roles: they stay in this chat until you save them as " + presetRow.on + "."
                : "Role changes stay in this chat until you save them as " + presetRow.on + "."
            color: Theme.t3
            font.pixelSize: Theme.small
        }
        Rectangle {
            visible: hubDialog.hub !== null && hubDialog.hub.presets !== undefined
            Layout.fillWidth: true
            implicitHeight: 1
            color: Theme.l2
        }

        Label {
            visible: hubDialog.hub === null
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 24
            verticalAlignment: Text.AlignTop
            text: hubDialog.problem !== "" ? hubDialog.problem : "Reading the models…"
            WaitProbe { name: "models: roles"; screen: "models"; waiting: hubDialog.problem === "" && hubDialog.hub === null }
            color: Theme.t3
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
        }

        ModelBrowser {
            id: hubBrowser
            owner: hubDialog
            visible: hubDialog.hub !== null && hubDialog.view === "models" && hubDialog.hub.providers !== undefined
            Layout.fillWidth: true
            Layout.fillHeight: true
        }
        RowLayout {
            visible: hubDialog.hub !== null && !(hubDialog.view === "models" && hubDialog.hub.providers !== undefined)
            Layout.fillWidth: true
            Layout.fillHeight: true
            spacing: 0
            ColumnLayout {
                // A ColumnLayout in a row fills by default: the roles keep their width, the picked role takes the rest.
                Layout.fillWidth: false
                Layout.preferredWidth: 288
                Layout.fillHeight: true
                spacing: 0
            // The roles, in omp's two groups.
            ListView {
                id: rolesList
                SmoothScroll {}
                topMargin: 6
                bottomMargin: 6
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                model: hubDialog.roleRows
                // The picked role is brought to the middle when it is out of sight, as the web's `focus()` does.
                readonly property string pickedName: hubDialog.pickedRole === undefined ? "" : hubDialog.pickedRole.role
                onPickedNameChanged: Qt.callLater(showPicked)
                onModelChanged: Qt.callLater(showPicked)
                function showPicked() {
                    const at = hubDialog.roleRows.findIndex((row) => row.kind === "role" && row.role.role === pickedName)
                    const row = itemAtIndex(at)
                    if (at < 0 || height <= 0 || (row !== null && row.y >= contentY && row.y + row.height <= contentY + height)) return
                    positionViewAtIndex(at, ListView.Center)
                    if (atYEnd) contentY = originY + contentHeight + bottomMargin - height
                }
                activeFocusOnTab: true
                Accessible.role: Accessible.List
                Accessible.name: "Roles"
                Keys.onUpPressed: hubDialog.step(-1)
                Keys.onDownPressed: hubDialog.step(1)
                Keys.onReturnPressed: modelsList.forceActiveFocus()
                Keys.onEnterPressed: modelsList.forceActiveFocus()
                Keys.onRightPressed: modelsList.forceActiveFocus()
                Keys.onPressed: (event) => {
                    if (event.modifiers !== Qt.NoModifier) return
                    if (event.key === Qt.Key_X || event.key === Qt.Key_Backspace || event.key === Qt.Key_Delete) {
                        hubDialog.clear()
                        event.accepted = true
                    } else if (event.key === Qt.Key_T && levelRepeater.count > 0) {
                        const at = hubDialog.own.thinkingLevels.indexOf(hubDialog.pickedRole.thinkingLevel === null ? "inherit" : hubDialog.pickedRole.thinkingLevel)
                        levelRepeater.itemAt(Math.max(0, at)).forceActiveFocus()
                        event.accepted = true
                    } else if (event.key === Qt.Key_K) {
                        hubDialog.openCompaction()
                        event.accepted = true
                    }
                }
                delegate: Item {
                    id: roleRow
                    required property var modelData
                    readonly property bool chosen: modelData.kind === "role" && hubDialog.pickedRole !== undefined
                                                   && modelData.role.role === hubDialog.pickedRole.role
                    readonly property string level: modelData.kind !== "role" || modelData.role.thinkingLevel === null
                                                    || modelData.role.thinkingLevel === "inherit" ? "" : " · " + modelData.role.thinkingLevel
                    width: ListView.view.width
                    implicitHeight: modelData.kind === "title" ? 27.4 : (Theme.body + Theme.px(11)) * 1.4 + 14
                    Accessible.role: modelData.kind === "role" ? Accessible.ListItem : Accessible.Heading
                    Accessible.name: modelData.kind === "title" ? modelData.text
                        : (modelData.role.tag === null ? modelData.role.name : modelData.role.tag + " " + modelData.role.name) + ": " +
                          H.roleValueText(modelData.role) + level
                    Accessible.selected: chosen
                    Label {
                        visible: roleRow.modelData.kind === "title"
                        x: 16
                        anchors.bottom: parent.bottom
                        anchors.bottomMargin: 4
                        text: roleRow.modelData.kind === "title" ? roleRow.modelData.text : ""
                        color: Theme.t3
                        font.pixelSize: Theme.px(11)
                        font.weight: Font.Medium
                    }
                    Rectangle {
                        visible: roleRow.modelData.kind === "role"
                        anchors.fill: parent
                        anchors.leftMargin: 6
                        anchors.rightMargin: 6
                        radius: Theme.radius(6)
                        color: roleRow.chosen ? Theme.l2 : roleHover.hovered ? Theme.l1 : "transparent"
                        border.width: roleRow.chosen && rolesList.activeFocus ? 2 : 0
                        border.color: Theme.accent
                        HoverHandler { id: roleHover }
                        TapHandler {
                            onTapped: {
                                hubDialog.pick(roleRow.modelData.role)
                                rolesList.forceActiveFocus()
                            }
                        }
                        ColumnLayout {
                            id: roleColumn
                            x: 10
                            y: 6
                            width: parent.width - 20
                            spacing: 2
                            RowLayout {
                                spacing: 8
                                Label {
                                    text: roleRow.modelData.kind !== "role" ? "" : roleRow.modelData.role.tag === null ? roleRow.modelData.role.name : roleRow.modelData.role.tag
                                    color: Theme.t1
                                    font.family: Theme.mono
                                    font.pixelSize: Theme.px(11)
                                    // The web's `tracking-wide`.
                                    font.letterSpacing: 0.025 * font.pixelSize
                                }
                                Label {
                                    visible: roleRow.modelData.kind === "role" && roleRow.modelData.role.tag !== null
                                    text: roleRow.modelData.kind === "role" ? roleRow.modelData.role.name : ""
                                    color: roleRow.chosen ? Theme.t1 : Theme.t2
                                    font.pixelSize: Theme.px(13)
                                }
                            }
                            Label {
                                Layout.fillWidth: true
                                text: roleRow.modelData.kind === "role" ? H.roleValueText(roleRow.modelData.role) + roleRow.level : ""
                                color: roleRow.modelData.kind === "role" && (roleRow.modelData.role.autoSelected || roleRow.modelData.role.model === null)
                                       && !roleRow.chosen ? Theme.t3 : Theme.t1
                                font.family: Theme.mono
                                font.pixelSize: Theme.px(11)
                                elide: Text.ElideRight
                            }
                        }
                    }
                }
            }
                Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
                // "New role…": a name of your own; giving it a model creates it in omp's settings.
                ColumnLayout {
                    id: newRoleBox
                    Layout.fillWidth: true
                    Layout.margins: 6
                    spacing: 4
                    property var typed: null
                    readonly property bool taken: typed !== null && hubDialog.hub !== null && hubDialog.hub.roles.some((each) => each.role === typed)
                    readonly property bool allowed: typed !== null && H.ompName(typed) && !taken
                    SettingRow.Plain {
                        visible: parent.typed === null
                        text: "New role…"
                        onClicked: {
                            parent.typed = ""
                            newRoleField.forceActiveFocus()
                        }
                    }
                    SettingRow.Field {
                        id: newRoleField
                        visible: parent.typed !== null
                        Layout.fillWidth: true
                        placeholderText: "name, then Enter"
                        text: parent.typed === null ? "" : parent.typed
                        Accessible.name: "New role's name"
                        onTextEdited: parent.typed = text
                        onAccepted: {
                            if (!parent.allowed) return
                            hubDialog.created = parent.typed
                            hubDialog.picked = parent.typed
                            hubDialog.query = ""
                            parent.typed = null
                        }
                    }
                    Label {
                        visible: parent.typed !== null && parent.typed !== "" && !parent.allowed
                        Layout.fillWidth: true
                        text: parent.taken ? "That role is there already." : "A role's name is a letter, then letters, digits, - or _."
                        color: Theme.bad
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                }
            }
            Rectangle { Layout.fillHeight: true; implicitWidth: 1; color: Theme.l2 }
            // The picked role: its levels, Clear role, and the models it takes.
            ColumnLayout {
                Layout.fillWidth: true
                // Its width is what the dialog leaves it, never its rows' own (the level chips wrap instead).
                Layout.preferredWidth: 1
                Layout.fillHeight: true
                Layout.margins: 12
                spacing: 8
                // "Assigning DEFAULT" at the left, the levels at the right, Clear role after them or, short of room, under
                // them at the left (the web's `flex-wrap` with a spacer).
                Item {
                    id: assigning
                    Layout.fillWidth: true
                    readonly property bool levelled: hubDialog.own !== undefined && hubDialog.own.thinkingLevels.length > 0
                    readonly property bool levelsUnder: levelled && assignWords.implicitWidth + 16 + levels.wanted > width
                    readonly property real used: assignWords.implicitWidth + 16 + (levelled ? levels.wanted + 8 : 0) + clearRole.implicitWidth
                    readonly property bool clearUnder: clearRole.visible && (levelsUnder || used > width)
                    readonly property real line: clearRole.visible && !clearUnder ? 28 : levelled && !levelsUnder ? 24 : 18
                    readonly property real levelsEnd: levelsUnder ? levels.y + levels.height : line
                    implicitHeight: clearUnder ? levelsEnd + 8 + 28 : levelsEnd
                    Label {
                        id: assignWords
                        height: assigning.line
                        verticalAlignment: Text.AlignVCenter
                        textFormat: Text.StyledText
                        text: hubDialog.pickedRole === undefined ? ""
                              : "Assigning <font color=\"" + Theme.t1 + "\"><b>" + (hubDialog.pickedRole.tag === null ? hubDialog.pickedRole.name : hubDialog.pickedRole.tag) + "</b></font>"
                        color: Theme.t2
                        font.pixelSize: Theme.body
                    }
                    Flow {
                        id: levels
                        // All on one line, as wide as they are; narrower than that they wrap.
                        readonly property real wanted: {
                            let sum = levelsWord.implicitWidth
                            for (let at = 0; at < levelRepeater.count; at += 1) {
                                const each = levelRepeater.itemAt(at)
                                if (each !== null) sum += 8 + each.implicitWidth
                            }
                            return Math.ceil(sum)
                        }
                        visible: assigning.levelled
                        x: assigning.levelsUnder ? 0 : assigning.width - width - (clearRole.visible && !assigning.clearUnder ? clearRole.width + 8 : 0)
                        y: assigning.levelsUnder ? assigning.line + 8 : (assigning.line - 24) / 2
                        width: Math.min(wanted, assigning.width)
                        spacing: 8
                        Accessible.role: Accessible.Grouping
                        Accessible.name: "Thinking level"
                        Label { id: levelsWord; height: 24; verticalAlignment: Text.AlignVCenter; text: "Thinking"; color: Theme.t3; font.pixelSize: Theme.small }
                        Repeater {
                            id: levelRepeater
                            model: hubDialog.own === undefined ? [] : hubDialog.own.thinkingLevels
                            delegate: AppToggle {
                                required property string modelData
                                text: modelData
                                picked: (hubDialog.pickedRole.thinkingLevel === null ? "inherit" : hubDialog.pickedRole.thinkingLevel) === modelData
                                enabled: !hubDialog.pending
                                onClicked: if (!picked) hubDialog.assign(hubDialog.own, modelData)
                            }
                        }
                    }
                    SettingRow.Plain {
                        id: clearRole
                        x: assigning.clearUnder ? 0 : assigning.width - width
                        y: assigning.clearUnder ? assigning.levelsEnd + 8 : 0
                        visible: hubDialog.pickedRole !== undefined && hubDialog.pickedRole.value !== null
                        outlined: true
                        enabled: !hubDialog.pending
                        text: "Clear role"
                        ToolTip.visible: hovered
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: "Back to omp's auto-selection (X)"
                        onClicked: hubDialog.clear()
                    }
                }
                // The role's model's compaction limit (K): where it compacts and what decides it, and a field for its own
                // entry with omp's line for what is typed; a limit that opens the model's larger window asks first.
                // A search engine reads no context: it never compacts.
                Rectangle {
                    objectName: "compaction-limit"
                    visible: hubDialog.roleEntry !== undefined && hubDialog.roleEntry.compaction !== undefined
                             && hubDialog.roleEntry.kind !== "search"
                    Layout.fillWidth: true
                    implicitHeight: compactColumn.implicitHeight + 18
                    radius: Theme.radius(6)
                    color: "transparent"
                    border.color: Theme.l2
                    Accessible.role: Accessible.Grouping
                    Accessible.name: "Compaction limit"
                    Timer {
                        id: previewTimer
                        interval: 150
                        onTriggered: {
                            if (hubDialog.compactText === null || hubDialog.compactText.trim() === "") return
                            hubDialog.previewAsked = hubDialog.compactText
                            session.hostRequest("hub:preview", "preview_compaction_point", JSON.stringify({
                                provider: hubDialog.roleEntry.provider,
                                modelId: hubDialog.roleEntry.modelId,
                                input: hubDialog.compactText,
                            }))
                        }
                    }
                    ColumnLayout {
                        id: compactColumn
                        x: 11
                        y: 9
                        width: parent.width - 22
                        spacing: 6
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 8
                            Label {
                                Layout.fillWidth: true
                                Layout.preferredWidth: 1
                                text: hubDialog.roleEntry === undefined || hubDialog.roleEntry.compaction === undefined ? ""
                                      : H.compactionWords(hubDialog.roleEntry, hubDialog.roleEntry.compaction)
                                color: Theme.t3
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
                            }
                            SettingRow.Plain {
                                visible: hubDialog.compactText === null
                                outlined: true
                                enabled: !hubDialog.pending
                                text: "Compaction limit…"
                                ToolTip.visible: hovered
                                ToolTip.delay: Theme.tipDelay
                                ToolTip.text: "When this model's chats compact (K)"
                                onClicked: hubDialog.openCompaction()
                            }
                        }
                        Flow {
                            visible: hubDialog.compactText !== null
                            Layout.fillWidth: true
                            spacing: 6
                            SettingRow.Field {
                                id: compactField
                                implicitWidth: 112
                                font.family: Theme.mono
                                placeholderText: "400k"
                                text: hubDialog.compactText === null ? "" : hubDialog.compactText
                                Accessible.name: "Compaction limit for " + (hubDialog.roleEntry === undefined ? "" : hubDialog.roleEntry.name)
                                onTextEdited: {
                                    hubDialog.compactText = text
                                    hubDialog.compactError = ""
                                    previewTimer.restart()
                                }
                                onAccepted: hubDialog.saveCompaction()
                            }
                            SettingRow.Plain {
                                filled: true
                                enabled: !hubDialog.pending
                                text: hubDialog.compactConfirming ? "Save anyway" : "Save"
                                onClicked: hubDialog.saveCompaction()
                            }
                            SettingRow.Plain {
                                text: "Cancel"
                                onClicked: hubDialog.closeCompaction()
                            }
                        }
                        // omp's order: the last refusal, a warning still to accept, its line for the typed text, else what
                        // the field reads.
                        Label {
                            visible: hubDialog.compactText !== null
                            Layout.fillWidth: true
                            readonly property bool previewed: hubDialog.compactText !== null && hubDialog.compactText.trim() !== ""
                                && hubDialog.compactPreview !== null && hubDialog.compactPreview.value === hubDialog.compactText
                                && hubDialog.compactPreview.line !== null
                            text: hubDialog.compactError !== "" ? hubDialog.compactError
                                  : hubDialog.compactConfirming ? hubDialog.compactWarning.message
                                  : previewed ? hubDialog.compactPreview.line : H.COMPACTION_HINT
                            color: hubDialog.compactError !== "" ? Theme.bad : hubDialog.compactConfirming ? Theme.warn
                                   : previewed ? Theme.t2 : Theme.t3
                            font.pixelSize: Theme.small
                            wrapMode: Text.Wrap
                            Accessible.role: Accessible.StatusBar
                        }
                    }
                }
                // The role's fallback chain: the models omp's retry falls back to, in order, when the role's model fails.
                // A host older than fallbacks sends none.
                Loader {
                    id: searchLoader
                    active: hubDialog.opened && hubDialog.pickedRole !== undefined && hubDialog.pickedRole.role === "web"
                    visible: hubDialog.searchShown || (item !== null && item.listed === null)
                    Layout.fillWidth: true
                    Layout.fillHeight: hubDialog.searchShown
                    sourceComponent: SearchEngines {
                        owner: hubDialog
                        role: hubDialog.pickedRole
                    }
                }
                Rectangle {
                    id: fallbackBox
                    objectName: "role-fallbacks"
                    visible: hubDialog.listedRole !== undefined && hubDialog.listedRole.fallbacks !== undefined && !hubDialog.searchShown
                    Layout.fillWidth: true
                    implicitHeight: fallbackColumn.implicitHeight + 18
                    radius: Theme.radius(6)
                    color: "transparent"
                    border.color: Theme.l2
                    Accessible.role: Accessible.Grouping
                    Accessible.name: "Fallbacks"
                    readonly property var chain: visible ? hubDialog.listedRole.fallbacks : []
                    readonly property string label: hubDialog.pickedRole === undefined ? ""
                        : hubDialog.pickedRole.tag === null ? hubDialog.pickedRole.name : hubDialog.pickedRole.tag
                    readonly property var candidates: visible ? H.fallbackCandidates(hubDialog.hub, hubDialog.listedRole) : []
                    ColumnLayout {
                        id: fallbackColumn
                        x: 11
                        y: 9
                        width: parent.width - 22
                        spacing: 4
                        Label {
                            Layout.fillWidth: true
                            text: fallbackBox.chain.length === 0
                                  ? "No fallbacks: when " + fallbackBox.label + "'s model fails, omp retries it alone."
                                  : "When " + fallbackBox.label + "'s model fails, omp tries these, in order:"
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            wrapMode: Text.Wrap
                        }
                        Repeater {
                            model: fallbackBox.chain
                            delegate: RowLayout {
                                id: fallbackRow
                                required property string modelData
                                required property int index
                                readonly property string title: H.selectorName(modelData, hubDialog.hub)
                                Layout.fillWidth: true
                                spacing: 4
                                Label {
                                    Layout.preferredWidth: 16
                                    horizontalAlignment: Text.AlignRight
                                    text: fallbackRow.index + 1
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                }
                                Label {
                                    Layout.fillWidth: true
                                    Layout.preferredWidth: 1
                                    text: fallbackRow.title
                                    color: Theme.t1
                                    font.pixelSize: Theme.px(13)
                                    elide: Text.ElideRight
                                    HoverHandler { id: selectorHover }
                                    ToolTip.visible: selectorHover.hovered && fallbackRow.title !== fallbackRow.modelData
                                    ToolTip.delay: Theme.tipDelay
                                    ToolTip.text: fallbackRow.modelData
                                }
                                SettingRow.Plain {
                                    shape: "arrow-up"
                                    leftPadding: 6
                                    rightPadding: 6
                                    enabled: !hubDialog.pending && fallbackRow.index > 0
                                    Accessible.name: fallbackRow.title + " earlier"
                                    onClicked: hubDialog.setFallbacks(H.moveFallback(fallbackBox.chain, fallbackRow.index, -1))
                                }
                                SettingRow.Plain {
                                    shape: "arrow-down"
                                    leftPadding: 6
                                    rightPadding: 6
                                    enabled: !hubDialog.pending && fallbackRow.index < fallbackBox.chain.length - 1
                                    Accessible.name: fallbackRow.title + " later"
                                    onClicked: hubDialog.setFallbacks(H.moveFallback(fallbackBox.chain, fallbackRow.index, 1))
                                }
                                SettingRow.Plain {
                                    shape: "x"
                                    leftPadding: 6
                                    rightPadding: 6
                                    enabled: !hubDialog.pending
                                    Accessible.name: "Remove " + fallbackRow.title
                                    onClicked: hubDialog.setFallbacks(fallbackBox.chain.filter((each, at) => at !== fallbackRow.index))
                                }
                            }
                        }
                        SettingRow.Picker {
                            visible: fallbackBox.candidates.length > 0
                            Layout.fillWidth: true
                            large: true
                            enabled: !hubDialog.pending
                            model: fallbackBox.candidates.map((each) => each.name + " (" + hubDialog.keyOf(each) + ")")
                            currentIndex: -1
                            // A ComboBox picks its first entry whenever its model changes: nothing is chosen here.
                            onModelChanged: currentIndex = -1
                            displayText: "Add a fallback…"
                            Accessible.name: "Add a fallback"
                            onActivated: (index) => {
                                hubDialog.setFallbacks(fallbackBox.chain.concat([hubDialog.keyOf(fallbackBox.candidates[index])]))
                                currentIndex = -1
                            }
                        }
                    }
                }
                SettingRow.Field {
                    id: searchField
                    visible: !hubDialog.searchShown
                    Layout.fillWidth: true
                    placeholderText: "Search models"
                    text: hubDialog.query
                    Accessible.name: "Search models"
                    onTextEdited: hubDialog.query = text
                    Keys.onDownPressed: modelsList.forceActiveFocus()
                }
                Label {
                    visible: hubDialog.models.length === 0 && !hubDialog.searchShown
                    text: hubDialog.query === "" ? "No model can take this role." : "No model matches."
                    color: Theme.t3
                    font.pixelSize: Theme.px(13)
                }
                ListView {
                    id: modelsList
                    SmoothScroll {}
                    visible: !hubDialog.searchShown
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    model: hubDialog.models
                    activeFocusOnTab: true
                    keyNavigationEnabled: true
                    highlightFollowsCurrentItem: true
                    Accessible.role: Accessible.List
                    Accessible.name: "Models"
                    ScrollBar.vertical: AppScrollBar {}
                    Keys.onLeftPressed: rolesList.forceActiveFocus()
                    Keys.onReturnPressed: if (currentIndex >= 0) hubDialog.assign(hubDialog.models[currentIndex])
                    Keys.onEnterPressed: if (currentIndex >= 0) hubDialog.assign(hubDialog.models[currentIndex])
                    Keys.onSpacePressed: if (currentIndex >= 0) hubDialog.assign(hubDialog.models[currentIndex])
                    delegate: Rectangle {
                        id: modelRow
                        required property var modelData
                        required property int index
                        readonly property string key: hubDialog.keyOf(modelData)
                        readonly property var role: hubDialog.pickedRole
                        readonly property bool assigned: role !== undefined && role.model !== null && !role.autoSelected && key === hubDialog.keyOf(role.model)
                        readonly property bool inUse: hubDialog.hub !== null && hubDialog.hub.current !== null && key === hubDialog.keyOf(hubDialog.hub.current)
                        width: ListView.view.width
                        implicitHeight: Theme.body * 1.4 + 12
                        radius: Theme.radius(6)
                        color: modelHover.hovered || (ListView.isCurrentItem && modelsList.activeFocus) ? Theme.l1 : "transparent"
                        border.width: ListView.isCurrentItem && modelsList.activeFocus ? 2 : 0
                        border.color: Theme.accent
                        Accessible.role: Accessible.ListItem
                        Accessible.name: modelData.name + ", " + key + (inUse ? ", in use" : "")
                        Accessible.selected: assigned
                        HoverHandler { id: modelHover }
                        TapHandler {
                            onTapped: {
                                modelsList.currentIndex = modelRow.index
                                hubDialog.assign(modelRow.modelData)
                            }
                        }
                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 10
                            anchors.rightMargin: 10
                            spacing: 8
                            Icon { shape: "check"; size: 14; color: Theme.accentInk; opacity: modelRow.assigned ? 1 : 0 }
                            Label { text: modelRow.modelData.name; color: Theme.t1; font.pixelSize: Theme.px(13); elide: Text.ElideRight; Layout.maximumWidth: 280 }
                            Label { Layout.fillWidth: true; text: modelRow.key; color: Theme.t3; font.family: Theme.mono; font.pixelSize: Theme.px(11); elide: Text.ElideRight }
                            Label { visible: modelRow.inUse; text: "in use"; color: Theme.accentInk; font.pixelSize: Theme.small }
                            Label {
                                Layout.preferredWidth: 48
                                horizontalAlignment: Text.AlignRight
                                text: H.windowText(modelRow.modelData.contextWindow)
                                color: Theme.t3
                                font.pixelSize: Theme.small
                            }
                        }
                    }
                }
            }
        }

        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        // The footer: what the last change said, where changes go, Close.
        RowLayout {
            Layout.fillWidth: true
            Layout.margins: 12
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            spacing: 8
            Label {
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                text: hubDialog.pending ? "Applying model…" : hubDialog.problem !== "" && hubDialog.hub !== null ? hubDialog.problem : hubDialog.statusLines.join(" · ")
                color: hubDialog.pending ? Theme.t3 : hubDialog.problem !== "" && hubDialog.hub !== null ? Theme.bad : Theme.t2
                font.pixelSize: Theme.small
                elide: Text.ElideRight
                Accessible.role: Accessible.StatusBar
            }
            Row {
                visible: hubDialog.hub !== null && hubDialog.hub.storage === "project"
                spacing: 8
                Accessible.role: Accessible.Grouping
                Accessible.name: "Save to"
                AppToggle { text: "Project"; picked: hubDialog.scope === "project"; onClicked: hubDialog.scope = "project" }
                AppToggle { text: "Global"; picked: hubDialog.scope === "global"; onClicked: hubDialog.scope = "global" }
            }
            SettingRow.Plain {
                outlined: true
                text: "Close"
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: "Close (Esc)"
                onClicked: hubDialog.close()
            }
        }
    }
}
