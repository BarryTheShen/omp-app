import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "hub.mjs" as H
import "omp.mjs" as Omp

// omp's Models view, the Models dialog's other half, as the web's `ModelBrowser` (`ModelHub.tsx`): its lists on the
// left (Recent, All models, the providers signed in with their counts, then those not signed in) and the list's models
// on the right, by kind and search. A picked model's roles are chips under the list, pressed where the role uses it: a
// chip gives the role the model, or clears the role. A provider not signed in says how to sign in to it, and one with a
// sign-in page signs in from here. `owner` is the dialog (`ModelsDialog.qml`): its hub, search and calls.
RowLayout {
    id: browser
    property var owner
    property string entry: "all"
    property string kindPick: "all"
    property string chosen: ""
    property string signingIn: ""
    property string signInProblem: ""

    readonly property var hub: owner.hub
    readonly property var providers: hub === null || hub.providers === undefined ? [] : hub.providers
    readonly property var list: entry === "recent" ? { kind: "recent" }
        : entry.startsWith("provider:") ? { kind: "provider", id: entry.slice("provider:".length) } : { kind: "all" }
    readonly property var provider: list.kind === "provider" ? providers.find((each) => each.id === list.id) : undefined
    readonly property var kinds: hub === null ? [] : H.kindsIn(H.modelsIn(hub, list, "all", ""))
    readonly property string shownKind: kinds.includes(kindPick) ? kindPick : "all"
    readonly property var models: hub === null ? [] : H.modelsIn(hub, list, shownKind, owner.query)
    readonly property var picked: hub === null || chosen === "" ? undefined : hub.models.find((each) => owner.keyOf(each) === chosen)
    readonly property var lists: {
        const rows = [
            { kind: "list", id: "recent", label: "Recent", count: hub === null || hub.recent === undefined ? 0 : hub.recent.length },
            { kind: "list", id: "all", label: "All models", count: hub === null ? 0 : hub.models.length },
        ]
        const signedIn = providers.filter((each) => !each.locked)
        const locked = providers.filter((each) => each.locked)
        if (signedIn.length > 0) rows.push({ kind: "title", label: "Providers" })
        for (const each of signedIn) rows.push({ kind: "list", id: "provider:" + each.id, label: each.id, count: each.models })
        if (locked.length > 0) rows.push({ kind: "title", label: "Not signed in" })
        for (const each of locked) rows.push({ kind: "list", id: "provider:" + each.id, label: each.id, count: null })
        return rows
    }

    function openList(id) {
        entry = id
        chosen = ""
        signInProblem = ""
    }
    function step(by) {
        const ids = lists.filter((row) => row.kind === "list").map((row) => row.id)
        const next = ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(entry) + by))]
        if (next !== undefined) openList(next)
    }
    function signIn(id) {
        signingIn = id
        signInProblem = ""
        session.hostRequest("hub:login", "login", JSON.stringify({ providerId: id }))
    }
    function focusLists() {
        listsView.forceActiveFocus()
    }
    Connections {
        target: session
        function onHostAnswered(tag, failed, answer) {
            if (tag !== "hub:login") return
            const id = browser.signingIn
            browser.signingIn = ""
            session.clearSignIn()
            if (failed) browser.signInProblem = "Could not sign in to " + id + ": " + answer
            else if (JSON.parse(answer).cancelled !== true) session.hostRequest("hub:read", "get_model_hub", "{}")
        }
    }

    spacing: 0
    // The lists.
    ListView {
        id: listsView
        SmoothScroll {}
        Layout.fillWidth: false
        Layout.preferredWidth: 288
        Layout.fillHeight: true
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        topMargin: 6
        model: browser.lists
        activeFocusOnTab: true
        Accessible.role: Accessible.List
        Accessible.name: "Lists"
        Keys.onUpPressed: browser.step(-1)
        Keys.onDownPressed: browser.step(1)
        Keys.onRightPressed: modelList.forceActiveFocus()
        delegate: Item {
            id: listRow
            required property var modelData
            readonly property bool chosen: modelData.kind === "list" && modelData.id === browser.entry
            width: ListView.view.width
            implicitHeight: modelData.kind === "title" ? 28 : 30
            Accessible.role: modelData.kind === "list" ? Accessible.ListItem : Accessible.Heading
            Accessible.name: modelData.count === null || modelData.count === undefined ? modelData.label : modelData.label + ", " + modelData.count
            Accessible.selected: chosen
            Label {
                visible: listRow.modelData.kind === "title"
                x: 16
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 4
                text: listRow.modelData.label
                color: Theme.t3
                font.pixelSize: Theme.px(11)
                font.weight: Font.Medium
            }
            Rectangle {
                visible: listRow.modelData.kind === "list"
                anchors.fill: parent
                anchors.leftMargin: 6
                anchors.rightMargin: 6
                radius: Theme.radius(6)
                color: listRow.chosen ? Theme.l2 : listHover.hovered ? Theme.l1 : "transparent"
                border.width: listRow.chosen && listsView.activeFocus ? 2 : 0
                border.color: Theme.accent
                HoverHandler { id: listHover }
                TapHandler {
                    onTapped: {
                        browser.openList(listRow.modelData.id)
                        listsView.forceActiveFocus()
                    }
                }
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    spacing: 8
                    Label {
                        Layout.fillWidth: true
                        text: listRow.modelData.label
                        color: listRow.chosen ? Theme.t1 : Theme.t2
                        font.pixelSize: Theme.px(13)
                        elide: Text.ElideRight
                    }
                    Label {
                        visible: listRow.modelData.count !== null && listRow.modelData.count !== undefined
                        text: visible ? listRow.modelData.count : ""
                        // On the picked row's shade the dim text would fall under the contrast line: full text there.
                        color: listRow.chosen ? Theme.t1 : Theme.t3
                        font.pixelSize: Theme.small
                    }
                }
            }
        }
    }
    Rectangle { Layout.fillHeight: true; implicitWidth: 1; color: Theme.l2 }
    // The list's models, or how to sign in to a provider that is not.
    ColumnLayout {
        Layout.fillWidth: true
        Layout.preferredWidth: 1
        Layout.fillHeight: true
        Layout.margins: 12
        spacing: 8
        ColumnLayout {
            visible: browser.provider !== undefined && browser.provider.locked
            Layout.fillWidth: true
            spacing: 8
            Label {
                text: browser.provider === undefined ? "" : browser.provider.id + " is not signed in."
                color: Theme.t1
                font.pixelSize: Theme.px(13)
            }
            SettingRow.Plain {
                visible: browser.provider !== undefined && browser.provider.signIn !== null && browser.provider.signIn.kind === "oauth"
                outlined: true
                enabled: browser.signingIn === ""
                text: browser.signingIn === "" ? "Sign in to " + (browser.provider === undefined ? "" : browser.provider.id) : "Waiting…"
                onClicked: browser.signIn(browser.provider.id)
            }
            Label {
                visible: browser.provider !== undefined && (browser.provider.signIn === null || browser.provider.signIn.kind !== "oauth")
                Layout.fillWidth: true
                text: browser.provider === undefined ? ""
                      : browser.provider.signIn !== null && browser.provider.signIn.kind === "env"
                        ? "Set " + browser.provider.signIn.vars.join(" or ") + " to sign in."
                        : "Add an API key in " + Omp.OMP + "'s config to sign in."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            SignInProgress {
                visible: browser.signingIn !== ""
                Layout.fillWidth: true
                subject: browser.signingIn
                cancelTag: "hub:cancel"
            }
            Label {
                visible: browser.signInProblem !== ""
                Layout.fillWidth: true
                text: browser.signInProblem
                color: Theme.bad
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
                Accessible.role: Accessible.AlertMessage
            }
            Item { Layout.fillHeight: true }
        }
        // The kinds the list holds, when it holds any.
        Rectangle {
            visible: !(browser.provider !== undefined && browser.provider.locked) && browser.kinds.length > 0
            implicitWidth: kindRow.implicitWidth + 4
            implicitHeight: kindRow.implicitHeight + 4
            radius: Theme.radius(8)
            color: "transparent"
            border.color: Theme.l2
            Accessible.role: Accessible.Grouping
            Accessible.name: "Kind"
            Row {
                id: kindRow
                x: 2
                y: 2
                spacing: 2
                Repeater {
                    model: ["all"].concat(browser.kinds)
                    delegate: SettingRow.Segment {
                        required property string modelData
                        text: modelData === "all" ? "All" : (H.KIND_LABELS[modelData] || modelData)
                        picked: browser.shownKind === modelData
                        onClicked: browser.kindPick = modelData
                    }
                }
            }
        }
        SettingRow.Field {
            visible: !(browser.provider !== undefined && browser.provider.locked)
            Layout.fillWidth: true
            placeholderText: "Search models"
            text: browser.owner.query
            Accessible.name: "Search models"
            onTextEdited: browser.owner.query = text
            Keys.onDownPressed: modelList.forceActiveFocus()
        }
        Label {
            visible: !(browser.provider !== undefined && browser.provider.locked) && browser.models.length === 0
            text: browser.list.kind === "recent" && browser.owner.query === "" && browser.shownKind === "all"
                  ? "No model used yet." : "No model matches."
            color: Theme.t3
            font.pixelSize: Theme.px(13)
        }
        ListView {
            id: modelList
            SmoothScroll {}
            visible: !(browser.provider !== undefined && browser.provider.locked)
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            model: browser.models
            activeFocusOnTab: true
            keyNavigationEnabled: true
            Accessible.role: Accessible.List
            Accessible.name: "Models"
            ScrollBar.vertical: AppScrollBar {}
            Keys.onLeftPressed: listsView.forceActiveFocus()
            Keys.onReturnPressed: if (currentIndex >= 0) browser.chosen = browser.owner.keyOf(browser.models[currentIndex])
            Keys.onEnterPressed: if (currentIndex >= 0) browser.chosen = browser.owner.keyOf(browser.models[currentIndex])
            Keys.onSpacePressed: if (currentIndex >= 0) browser.chosen = browser.owner.keyOf(browser.models[currentIndex])
            delegate: Rectangle {
                id: modelRow
                required property var modelData
                required property int index
                readonly property string key: browser.owner.keyOf(modelData)
                readonly property bool inUse: browser.hub.current !== null && key === browser.owner.keyOf(browser.hub.current)
                // The roles that use it as their own (not by omp's auto-selection).
                readonly property var uses: browser.hub.roles.filter((role) => role.model !== null && !role.autoSelected
                    && browser.owner.keyOf(role.model) === key).map((role) => role.tag === null ? role.name : role.tag)
                width: ListView.view.width
                implicitHeight: 30
                radius: Theme.radius(6)
                color: key === browser.chosen || modelHover.hovered || (ListView.isCurrentItem && modelList.activeFocus) ? Theme.l1 : "transparent"
                border.width: ListView.isCurrentItem && modelList.activeFocus ? 2 : 0
                border.color: Theme.accent
                Accessible.role: Accessible.ListItem
                Accessible.name: modelData.name + ", " + key + (inUse ? ", in use" : "")
                Accessible.selected: key === browser.chosen
                HoverHandler { id: modelHover }
                TapHandler {
                    onTapped: {
                        modelList.currentIndex = modelRow.index
                        browser.chosen = modelRow.key
                    }
                }
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    spacing: 8
                    Label { text: modelRow.modelData.name; color: Theme.t1; font.pixelSize: Theme.px(13); elide: Text.ElideRight; Layout.maximumWidth: 280 }
                    Label { Layout.fillWidth: true; text: modelRow.key; color: Theme.t3; font.family: Theme.mono; font.pixelSize: Theme.px(11); elide: Text.ElideRight }
                    Label {
                        visible: modelRow.uses.length > 0
                        text: modelRow.uses.join(" ")
                        color: Theme.accent
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(11)
                    }
                    Label { visible: modelRow.inUse; text: "in use"; color: Theme.accent; font.pixelSize: Theme.small }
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
        // The picked model's roles: pressed where the role uses it; a press gives the role the model or clears it.
        Rectangle {
            visible: browser.picked !== undefined && !(browser.provider !== undefined && browser.provider.locked)
            Layout.fillWidth: true
            implicitHeight: 1
            color: Theme.l2
        }
        Flow {
            visible: browser.picked !== undefined && !(browser.provider !== undefined && browser.provider.locked)
            Layout.fillWidth: true
            spacing: 6
            Accessible.role: Accessible.Grouping
            Accessible.name: browser.picked === undefined ? "" : "Roles for " + browser.picked.name
            Label {
                height: 24
                verticalAlignment: Text.AlignVCenter
                text: browser.picked === undefined ? "" : browser.picked.name + " for"
                color: Theme.t3
                font.pixelSize: Theme.small
            }
            Repeater {
                model: browser.picked === undefined ? [] : browser.hub.roles.filter((role) => browser.picked.roles.includes(role.role))
                delegate: SettingRow.Plain {
                    id: chip
                    required property var modelData
                    readonly property bool has: modelData.model !== null && !modelData.autoSelected
                                                && browser.owner.keyOf(modelData.model) === browser.chosen
                    implicitHeight: 24
                    leftPadding: 8
                    rightPadding: 8
                    filled: has
                    outlined: !has
                    enabled: !browser.owner.pending
                    text: modelData.tag === null ? modelData.name : modelData.tag
                    Accessible.role: Accessible.Button
                    Accessible.checkable: true
                    Accessible.checked: has
                    onClicked: has ? browser.owner.clearRole(modelData) : browser.owner.assignTo(modelData, browser.picked)
                }
            }
        }
    }
}
