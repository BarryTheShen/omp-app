import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// The chat's model as a chip under the message box; it opens the model menu, as the web app's (`ModelPicker.tsx`): a
// search; the model in use; omp's roles when there are two or more (a pick switches the chat to the role's model and level); the starred
// models (Favorites); the ones omp used most recently (Recent); then each provider's models; the hidden ones folded
// away at the end. A star or a hide is the server's, so every device lists the models alike. The arrow keys move
// through the rows and Enter picks one, Alt+S stars and Alt+H hides the model the keys are on; the search keeps the
// caret. A model that is a role's other than `default` shows with the role: "slow · Claude Opus".
ToolButton {
    id: chip
    objectName: "model"
    required property var session
    /** The widest the chip may be: in a box short of room its name shortens (the web's truncated model name). */
    property real maxWidth: Number.POSITIVE_INFINITY
    /** Its width with the whole name, whatever `maxWidth` says. */
    readonly property real naturalWidth: implicitContentWidth + leftPadding + rightPadding
    implicitWidth: Math.min(maxWidth, naturalWidth)
    /** "Roles and models…" at the menu's foot: the Models dialog, at the chat's role. */
    signal hubWanted(string role)
    readonly property var model: {
        try {
            return session.model === "" ? null : JSON.parse(session.model)
        } catch (error) {
            return null
        }
    }
    // The menu's listing (Qt's buttons have a `menu` of their own).
    readonly property var listing: {
        try {
            return session.modelMenu === "" ? null : JSON.parse(session.modelMenu)
        } catch (error) {
            return null
        }
    }
    readonly property var roles: {
        try {
            return session.roles === "" ? [] : JSON.parse(session.roles)
        } catch (error) {
            return []
        }
    }
    readonly property string named: model !== null && session.role !== "" && session.role !== "default" ? session.role : ""
    /** For each model (`provider/id`), omp's roles that use it, as tags on its row (the web's `roleTagsOf`). */
    readonly property var roleTags: {
        const tags = {}
        if (roles.length > 1)
            for (const each of roles) {
                const key = each.provider + "/" + each.modelId
                tags[key] = (tags[key] || []).concat([each.role])
            }
        return tags
    }
    property bool showHidden: false
    // Which row the arrow keys are on, among the rows that can be picked (Qt's buttons have a `highlighted` of their own).
    property int cursorRow: 0

    // The menu's rows in order: the roles, each section's heading and models, then Hidden (its fold and, opened or
    // searched, its models).
    readonly property var firstModel: rows.find((row) => row.kind === "model" && row.inUse !== true) ?? null
    readonly property var rows: {
        const out = []
        // The model the chat runs on stands first, also before the list is there.
        const searching = listing !== null && listing.searching
        if (model !== null && !searching) {
            out.push({ kind: "heading", text: "In use" })
            const key = model.provider + "/" + model.id
            const all = listing === null ? [] : listing.sections.map((section) => section.models).concat([listing.hidden])
            const listed = [].concat(...all).find((item) => item.key === key)
            out.push({ kind: "model", inUse: true, model: listed ?? { provider: model.provider, id: model.id, name: model.name, key: key, starred: false, hidden: false } })
        }
        if (listing === null) return out
        // With one role there is nothing to switch to; a search looks for models.
        if (roles.length > 1 && !listing.searching) {
            out.push({ kind: "heading", text: "Roles" })
            for (const role of roles) out.push({ kind: "role", role: role })
        }
        for (const section of listing.sections) {
            out.push({ kind: "heading", text: section.heading })
            for (const item of section.models) out.push({ kind: "model", model: item })
        }
        if (listing.hidden.length > 0) {
            out.push({ kind: "heading", text: "Hidden" })
            if (!listing.searching) out.push({ kind: "fold", count: listing.hidden.length })
            if (showHidden || listing.searching)
                for (const item of listing.hidden) out.push({ kind: "model", model: item })
        }
        return out
    }
    /**
     * A check for new models is said once it has gone on for a while, as on the web: over a good line it ends before the
     * words could be read.
     */
    readonly property bool checking: listing !== null && !listing.problem && listing.checking && listing.read
    property bool checkingLong: false
    onCheckingChanged: {
        checkingLong = false
        if (checking) checkingSoon.restart()
        else checkingSoon.stop()
    }
    Timer { id: checkingSoon; interval: 600; onTriggered: chip.checkingLong = true }
    /** The list itself: on its way, not read, or an older one while a newer comes. */
    readonly property string listStatus: listing === null ? "Loading models…"
        : listing.problem ? "Could not list the models: " + listing.problem
        : !listing.checking ? ""
        : !listing.read ? "Loading models…" : checkingLong ? "Checking for new models…" : ""
    readonly property var pickable: rows.map((row, index) => row.kind === "heading" ? -1 : index).filter((index) => index >= 0)
    readonly property var cursorItem: rows[pickable[cursorRow]]

    enabled: session.chatId !== ""
    // The web's `sm` ghost button: 28 px, 10 px aside and its line, 0.8rem type.
    implicitHeight: 28
    leftPadding: 11
    rightPadding: 11
    Accessible.name: "Model: " + (model ? model.name : "none") + (named === "" ? "" : " (" + named + ")")
    ToolTip.visible: hovered && !popup.visible
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: "Model  Alt+P"
    contentItem: RowLayout {
        spacing: 4
        Label {
            Layout.fillWidth: true
            text: (chip.named === "" ? "" : chip.named + " · ") + (chip.model ? (chip.model.name || chip.model.id) : "Choose a model")
            color: chip.hovered || popup.visible ? Theme.t1 : Theme.t2
            font.pixelSize: Math.round(Theme.control)
            font.letterSpacing: Theme.tight(Theme.control)
            font.weight: Font.Medium
            elide: Text.ElideRight
        }
        Icon { shape: "chevron-down"; size: 14; color: chip.hovered || popup.visible ? Theme.t1 : Theme.t2 }
    }
    background: Rectangle { radius: Theme.radius(6); color: chip.hovered || popup.visible ? Theme.l1 : "transparent" }
    onClicked: popup.visible ? popup.close() : popup.open()

    function pick(row) {
        if (row === undefined) return
        if (row.kind === "fold") {
            showHidden = !showHidden
            return
        }
        popup.close()
        if (row.inUse) return
        if (row.kind === "role") session.chooseRole(JSON.stringify(row.role))
        else session.chooseModel(row.model.provider, row.model.id)
    }

    Popup {
        id: popup
        objectName: "model-menu"
        focus: true
        y: -height - 4
        // Inside the window, as the web's popover keeps to the screen: at 480 px wide the 384 px menu ran past the
        // window's right edge (round 27). `margins` moves it in; the width gives way on a narrower window.
        margins: 8
        width: Math.min(384, (chip.Window.window ? chip.Window.width : 400) - 16)
        height: Math.min(460, column.implicitHeight)
        padding: 0
        onOpened: {
            chip.showHidden = false
            chip.cursorRow = 0
            search.text = ""
            chip.session.openModelMenu()
            search.forceActiveFocus()
        }
        background: PopSurface { radius: Theme.radius(8) }

        ColumnLayout {
            id: column
            anchors.fill: parent
            spacing: 0
            TextField {
                id: search
                Layout.fillWidth: true
                Layout.margins: 8
                Layout.bottomMargin: 0
                placeholderText: "Find a model"
                Accessible.name: "Find a model"
                color: Theme.t1
                placeholderTextColor: Theme.t3
                font.pixelSize: Theme.px(13)
                leftPadding: 31
                rightPadding: 8
                // The web's `CommandInput`: 32 px, a faint edge, a looking glass before the words.
                background: Rectangle {
                    implicitHeight: 32
                    radius: Theme.radius(8)
                    color: "transparent"
                    border.color: Theme.faded(Theme.t1, 0.045)
                    Icon { x: 9; anchors.verticalCenter: parent.verticalCenter; shape: "search"; size: 16; color: Theme.t3; opacity: 0.5 }
                }
                onTextEdited: {
                    chip.cursorRow = 0
                    chip.session.findModels(text)
                }
                Keys.onDownPressed: chip.cursorRow = Math.min(chip.pickable.length - 1, chip.cursorRow + 1)
                Keys.onUpPressed: chip.cursorRow = Math.max(0, chip.cursorRow - 1)
                Keys.onReturnPressed: chip.pick(chip.cursorItem)
                Keys.onEnterPressed: chip.pick(chip.cursorItem)
                Keys.onEscapePressed: popup.close()
                // The menu keeps its Alt+H while a model is under the keys: the window's Alt+H (omp's questions) waits.
                Keys.onShortcutOverride: (event) => {
                    const row = chip.cursorItem
                    if ((event.modifiers & Qt.AltModifier) && event.key === Qt.Key_H && row !== undefined
                            && row.kind === "model" && !row.inUse)
                        event.accepted = true
                }
                // Alt+S stars and Alt+H hides the model the keys are on; Alt+P closes the menu, as it opened it.
                Keys.onPressed: (event) => {
                    if (!(event.modifiers & Qt.AltModifier)) return
                    const at = chip.cursorItem
                    const row = at === undefined || at.inUse ? undefined : at
                    if (event.key === Qt.Key_P) {
                        popup.close()
                        event.accepted = true
                    } else if (row !== undefined && row.kind === "model" && event.key === Qt.Key_S) {
                        chip.session.starModel(row.model.key)
                        event.accepted = true
                    } else if (row !== undefined && row.kind === "model" && event.key === Qt.Key_H) {
                        chip.session.hideModel(row.model.key)
                        event.accepted = true
                    }
                }
            }
            Label {
                Layout.leftMargin: 12
                Layout.topMargin: 8
                Layout.rightMargin: 12
                Layout.fillWidth: true
                visible: text !== ""
                WaitProbe {
                    name: "models: list"
                    screen: "models"
                    waiting: chip.listing === null || (!chip.listing.problem && chip.listing.checking && !chip.listing.read)
                }
                text: chip.listStatus !== "" ? chip.listStatus : chip.rows.length === 0 ? "No model matches." : ""
                wrapMode: Text.Wrap
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
            ListView {
                id: list
                SmoothScroll {}
                Layout.fillWidth: true
                Layout.leftMargin: 8
                Layout.rightMargin: 8
                Layout.preferredHeight: Math.min(288, contentHeight + bottomMargin)
                bottomMargin: 4
                clip: true
                model: chip.rows
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: AppScrollBar { policy: ScrollBar.AsNeeded; width: 6 }
                currentIndex: chip.pickable[chip.cursorRow] ?? -1
                highlightFollowsCurrentItem: false
                // The first row comes with its heading.
                onCurrentIndexChanged: if (currentIndex === chip.pickable[0]) positionViewAtBeginning()
                                       else if (currentIndex >= 0) positionViewAtIndex(currentIndex, ListView.Contain)
                delegate: Loader {
                    required property var modelData
                    required property int index
                    width: ListView.view.width
                    sourceComponent: modelData.kind === "heading" ? heading
                                   : modelData.kind === "fold" ? fold
                                   : modelData.kind === "role" ? roleRow : modelRow
                    property var row: modelData
                    property bool lit: chip.pickable[chip.cursorRow] === index
                }
            }
            // The foot: the keys for stars and hidden models, which are kept on every device, and "Roles and models…",
            // omp's model panel at the chat's role.
            Rectangle {
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.rightMargin: 4
                Layout.bottomMargin: 4
                implicitHeight: footWords.implicitHeight + 9
                color: "transparent"
                Rectangle { anchors.top: parent.top; width: parent.width; height: 1; color: Theme.l2 }
                Label {
                    id: footWords
                    y: 5
                    x: 12
                    width: parent.width - rolesLink.width - 28
                    text: "Alt+S star · Alt+H hide · kept on every device"
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    lineHeight: Theme.px(16)
                    lineHeightMode: Text.FixedHeight
                    wrapMode: Text.Wrap
                }
                AppButton {
                    id: rolesLink
                    size: "xs"
                    variant: "ghost"
                    words: Theme.t2
                    weight: Font.Normal
                    objectName: "model-roles-link"
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.right: parent.right
                    anchors.rightMargin: 12
                    implicitHeight: 24
                    leftPadding: 6
                    rightPadding: 6
                    text: "Roles and models…"
                    onClicked: {
                        popup.close()
                        chip.hubWanted(chip.session.role === "" ? "default" : chip.session.role)
                    }
                }
            }
        }
    }

    Component {
        id: heading
        Label {
            readonly property var row: parent ? parent.row : ({})
            // A group's own 4 px (and the one before's) around the heading's 6 (the web's `CommandGroup`).
            topPadding: parent !== null && parent.index === 0 ? 10 : 14
            bottomPadding: 6
            leftPadding: 8
            text: row.text
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            font.weight: Font.Medium
        }
    }
    Component {
        id: fold
        Rectangle {
            readonly property var row: parent ? parent.row : ({})
            readonly property bool lit: parent ? parent.lit : false
            implicitHeight: Theme.body * 1.4 + 12
            radius: Theme.radius(4)
            color: lit || foldHover.hovered ? Theme.faded(Theme.t1, 0.07) : "transparent"
            Accessible.role: Accessible.MenuItem
            HoverHandler { id: foldHover }
            TapHandler { onTapped: chip.pick(row) }
            Row {
                anchors.verticalCenter: parent.verticalCenter
                x: 8
                spacing: 6
                Icon { anchors.verticalCenter: parent.verticalCenter; shape: "chevron-right"; rotation: chip.showHidden ? 90 : 0; color: Theme.t3 }
                Label {
                    anchors.verticalCenter: parent.verticalCenter
                    text: chip.showHidden ? "Fold them away" : "Show " + row.count + " hidden " + (row.count === 1 ? "model" : "models")
                    color: Theme.t3
                    font.pixelSize: Theme.body
                }
            }
        }
    }
    // A role: its name, its model and the level it names.
    Component {
        id: roleRow
        Rectangle {
            id: roleItem
            readonly property var row: parent ? parent.row : ({})
            readonly property bool lit: parent ? parent.lit : false
            readonly property var role: row.role
            implicitHeight: Theme.body * 1.4 + 12
            radius: Theme.radius(4)
            color: lit || roleHover.hovered ? Theme.faded(Theme.t1, 0.07) : "transparent"
            Accessible.role: Accessible.MenuItem
            Accessible.name: role.role + ": " + role.name
            HoverHandler { id: roleHover }
            TapHandler { onTapped: chip.pick(roleItem.row) }
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 8
                spacing: 8
                Label { Layout.preferredWidth: 64; text: roleItem.role.role; color: Theme.t2; font.pixelSize: Theme.px(13); elide: Text.ElideRight }
                Label { Layout.fillWidth: true; text: roleItem.role.name; color: Theme.t1; font.pixelSize: Theme.px(13); elide: Text.ElideRight }
                Label { visible: roleItem.role.thinkingLevel !== null; text: roleItem.role.thinkingLevel || ""; color: Theme.t3; font.pixelSize: Theme.px(11) }
                Icon { shape: "check"; size: 16; opacity: roleItem.role.role === chip.session.role ? 1 : 0; color: Theme.t1 }
            }
        }
    }
    Component {
        id: modelRow
        Rectangle {
            id: item
            readonly property var row: parent ? parent.row : ({})
            readonly property bool lit: parent ? parent.lit : false
            readonly property var entry: row.model
            /** The first model shows its star too while no other's row is picked: the tour points at it. */
            readonly property bool pointed: {
                if (row.inUse === true || chip.firstModel === null || entry.key !== chip.firstModel.model.key) return false
                const at = chip.rows[chip.pickable[chip.cursorRow]]
                return at === undefined || at.kind !== "model" || at.inUse === true
            }
            readonly property bool current: chip.model !== null && chip.model.provider === entry.provider && chip.model.id === entry.id
            implicitHeight: Theme.body * 1.4 + 12
            radius: Theme.radius(4)
            color: lit || itemHover.hovered ? Theme.faded(Theme.t1, 0.07) : "transparent"
            Accessible.role: Accessible.MenuItem
            Accessible.name: entry.name
            HoverHandler { id: itemHover; acceptedDevices: Theme.pointers }
            TapHandler { onTapped: chip.pick(item.row) }
            // Its name, omp's roles that use it, its id and the chat's check, with room for the two buttons at the end. Where
            // a row is short of room the id gives way first, then the roles (the web's `MenuRow`).
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: item.row.inUse ? 8 : 64
                spacing: 8
                Label {
                    id: itemName
                    Layout.fillWidth: true
                    Layout.minimumWidth: Math.min(implicitWidth, item.width - 96)
                    text: item.entry.name || item.entry.id
                    color: item.entry.hidden && !item.lit ? Theme.t3 : Theme.t1
                    font.pixelSize: Theme.px(13)
                    elide: Text.ElideRight
                }
                Repeater {
                    model: item.row.inUse ? [] : chip.roleTags[item.entry.key] || []
                    delegate: Rectangle {
                        required property string modelData
                        Layout.fillWidth: true
                        Layout.maximumWidth: tag.implicitWidth + 8
                        implicitWidth: tag.implicitWidth + 8
                        implicitHeight: Theme.px(18)
                        radius: Theme.radius(4)
                        color: Theme.l2
                        Label {
                            id: tag
                            anchors.verticalCenter: parent.verticalCenter
                            x: 4
                            width: parent.width - 8
                            text: parent.modelData
                            color: Theme.t2
                            font.pixelSize: Theme.px(11)
                            elide: Text.ElideRight
                        }
                    }
                }
                Label {
                    visible: !item.row.inUse
                    Layout.fillWidth: true
                    Layout.maximumWidth: Math.min(128, implicitWidth)
                    text: item.entry.id
                    color: item.lit ? Theme.t2 : Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(11)
                    elide: Text.ElideRight
                }
                Icon { shape: "check"; size: 16; opacity: item.current ? 1 : 0; color: Theme.t1 }
            }
            Row {
                visible: !item.row.inUse
                anchors.right: parent.right
                anchors.rightMargin: 4
                anchors.verticalCenter: parent.verticalCenter
                spacing: 2
                // Star and hide, on the server for every device; shown on the row the pointer or the keys are on (a
                // star always shows).
                ToolButton {
                    visible: itemHover.hovered || item.lit || item.entry.starred || item.pointed
                    objectName: "model-star"
                    implicitWidth: 24
                    implicitHeight: 24
                    Accessible.name: item.entry.starred ? "Unstar" : "Star"
                    contentItem: Item {
                        Icon {
                            anchors.centerIn: parent
                            shape: item.entry.starred ? "star-filled" : "star"
                            size: 14
                            color: item.entry.starred ? Theme.warn : Theme.t3
                        }
                    }
                    background: null
                    onClicked: chip.session.starModel(item.entry.key)
                }
                ToolButton {
                    // Its place stays, so a star that is on stands in one column.
                    opacity: itemHover.hovered || item.lit ? 1 : 0
                    containmentMask: opacity > 0 ? null : Theme.nowhere
                    implicitWidth: 24
                    implicitHeight: 24
                    Accessible.name: item.entry.hidden ? "Show in the list" : "Hide from the list"
                    // An eye to show, a crossed eye to hide, as the web's (`chat/ModelPicker.tsx`).
                    contentItem: Item {
                        Icon {
                            anchors.centerIn: parent
                            shape: item.entry.hidden ? "eye" : "eye-off"
                            size: 14
                            color: Theme.t3
                        }
                    }
                    background: null
                    onClicked: chip.session.hideModel(item.entry.key)
                }
            }
        }
    }
}
