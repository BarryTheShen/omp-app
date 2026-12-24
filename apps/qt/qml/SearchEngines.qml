import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Templates as T
import app.omp.desktop
import "search.mjs" as Search

// The Web search role's page in the Models dialog, as the web's `SearchEngines.tsx`: what a search tries, in order (the
// role's choice, then its fallbacks, as omp resolves them now), then every search engine omp has, grouped by whether
// omp can search with it, each saying where its key comes from. A row opens its key (a masked field saved in omp's own
// store through the open chat's omp; nothing here keeps a copy), the sign-in of an engine that signs in, a real test
// search, and its place in the order. When the chat's omp cannot list engines, `generic` says the dialog's usual role
// page is shown instead. `owner` is the dialog (`ModelsDialog.qml`), `role` the Web search role.
ColumnLayout {
    id: page
    objectName: "search-engines"
    property var owner
    property var role
    property var listed: null
    property string problem: ""
    property string query: ""
    property string opened: ""
    property bool chatModels: false
    // Each engine's running action (save, remove, test, sign-in), its last word, and the words a test adds to: kept
    // here by id, as saving a key moves its row to another group.
    property var rowStates: ({})
    readonly property bool generic: listed === null && problem !== ""

    readonly property var hub: owner.hub
    readonly property var engines: listed === null ? [] : listed.engines
    readonly property var order: listed === null ? [] : listed.order
    /** The fallbacks an edit starts from: the role's own, or omp's defaults as resolved when it has none. */
    readonly property var base: listed === null || role === undefined ? [] : listed.fallbacksSet ? role.fallbacks : order.slice(1)
    readonly property var groups: Search.engineGroups(engines, query)
    readonly property var others: hub === null || role === undefined ? [] : Search.searchingModels(hub, role.role, engines, query)
    readonly property bool othersShown: chatModels || query.trim() !== ""
    // omp's order is its resolution of the role's choice and fallbacks: read again when they change.
    readonly property string roleKey: role === undefined ? "" : (role.value === null ? "" : role.value) + "\n" + role.fallbacks.join("\n")
    onRoleKeyChanged: read()
    Component.onCompleted: read()

    function read() {
        session.hostRequest("search:list", "get_search_engines", "{}")
    }
    function engineAt(selector) {
        return engines.find((each) => "web/" + each.id === selector)
    }
    function modelAt(selector) {
        return hub === null ? undefined : hub.models.find((each) => owner.keyOf(each) === selector)
    }
    function nameOf(selector) {
        const engine = engineAt(selector)
        if (engine !== undefined) return engine.name
        const model = modelAt(selector)
        return model === undefined ? selector : model.name
    }
    function stateOf(id) {
        return rowStates[id] || { busy: "", note: null, before: "" }
    }
    function patchRow(id, patch) {
        const next = Object.assign({}, rowStates)
        next[id] = Object.assign({}, stateOf(id), patch)
        rowStates = next
    }
    function changed(engine) {
        listed = Object.assign({}, listed, { engines: engines.map((each) => (each.id === engine.id ? engine : each)) })
    }
    function test(id, before) {
        patchRow(id, { busy: "test", before: before })
        session.hostRequest("search:test:" + id, "test_search", JSON.stringify({ engine: id }))
    }
    function saveKey(id, key) {
        patchRow(id, { busy: "save", note: null })
        session.hostRequest("search:save:" + id, "set_search_key", JSON.stringify({ engine: id, key: key }))
    }
    function removeKey(id) {
        patchRow(id, { busy: "remove", note: null })
        session.hostRequest("search:remove:" + id, "remove_search_key", JSON.stringify({ engine: id }))
    }
    function signIn(engine) {
        if (engine.keyProvider === undefined) return
        patchRow(engine.id, { busy: "sign-in", note: null })
        session.hostRequest("search:login:" + engine.id, "login", JSON.stringify({ providerId: engine.keyProvider }))
    }
    function setOrder(chain) {
        owner.setFallbacks(chain)
    }
    Connections {
        target: session
        function onHostAnswered(tag, failed, answer) {
            if (!tag.startsWith("search:")) return
            if (tag === "search:list") {
                if (failed) page.problem = answer
                else {
                    page.listed = JSON.parse(answer)
                    page.problem = ""
                }
                return
            }
            const cut = tag.indexOf(":", "search:".length)
            const action = tag.slice("search:".length, cut)
            const id = tag.slice(cut + 1)
            if (action === "test") {
                const before = page.stateOf(id).before
                if (failed) page.patchRow(id, { busy: "", note: { ok: false, text: before + answer } })
                else {
                    const result = JSON.parse(answer)
                    page.patchRow(id, { busy: "", note: { ok: result.ok, text: before + Search.testWords(result) } })
                }
            } else if (action === "save") {
                if (failed) {
                    page.patchRow(id, { busy: "", note: { ok: false, text: "Not saved: " + answer } })
                    return
                }
                page.changed(JSON.parse(answer).engine)
                // Every saved key is checked with a real search; until it answers, the key is said to be saved.
                page.patchRow(id, { note: { ok: true, text: "Key saved. Checking it with a search…" } })
                page.test(id, "Key saved. ")
            } else if (action === "remove") {
                if (failed) {
                    page.patchRow(id, { busy: "", note: { ok: false, text: answer } })
                    return
                }
                const result = JSON.parse(answer)
                page.changed(result.engine)
                page.patchRow(id, { busy: "", note: { ok: true, text: result.removed === 1 ? "Key removed." : result.removed + " keys removed." } })
            } else if (action === "login") {
                session.clearSignIn()
                const engine = page.engines.find((each) => each.id === id)
                const named = engine === undefined ? id : engine.keyProviderName === undefined ? engine.name : engine.keyProviderName
                if (failed) page.patchRow(id, { busy: "", note: { ok: false, text: "Could not sign in to " + named + ": " + answer } })
                else {
                    page.patchRow(id, { busy: "" })
                    if (JSON.parse(answer).cancelled !== true) page.read()
                }
            }
        }
    }

    spacing: 8

    Label {
        visible: page.listed === null
        Layout.fillWidth: true
        text: page.problem === "" ? "Reading omp's search engines…" : page.problem
        WaitProbe { name: "settings: search engines"; screen: "settings"; waiting: page.problem === "" && page.listed === null }
        color: page.problem === "" ? Theme.t3 : Theme.bad
        font.pixelSize: page.problem === "" ? Theme.px(13) : Theme.small
        wrapMode: Text.Wrap
    }

    // What a search tries, in order.
    Rectangle {
        objectName: "search-order"
        visible: page.listed !== null
        Layout.fillWidth: true
        implicitHeight: orderColumn.implicitHeight + 18
        radius: Theme.radius(6)
        color: "transparent"
        border.color: Theme.l2
        Accessible.role: Accessible.Grouping
        Accessible.name: "Search order"
        ColumnLayout {
            id: orderColumn
            x: 10
            y: 9
            width: parent.width - 20
            spacing: 4
            Label {
                Layout.fillWidth: true
                text: page.order.length === 0 ? "omp has no engine to search with."
                      : "omp searches with the first; when it fails, it tries the next, in order"
                        + (page.listed !== null && page.listed.fallbacksSet ? "" : " (omp's default fallbacks)") + ":"
                color: Theme.t2
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            // A long order scrolls in its own box (the web's 8rem), leaving the engines room.
            Flickable {
                SmoothScroll {}
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(orderRows.implicitHeight, 128)
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                contentHeight: orderRows.implicitHeight
                ScrollBar.vertical: AppScrollBar {}
                ColumnLayout {
                    id: orderRows
                    width: parent.width
                    spacing: 0
                    Repeater {
                        model: page.order
                        delegate: RowLayout {
                            id: orderRow
                            required property string modelData
                            required property int index
                            readonly property var engine: page.engineAt(modelData)
                            readonly property string title: page.nameOf(modelData)
                            readonly property bool editable: index > 0 && page.base.includes(modelData)
                            readonly property int at: page.base.indexOf(modelData)
                            Layout.fillWidth: true
                            Layout.minimumHeight: 32
                            spacing: 8
                            Label { Layout.preferredWidth: 16; horizontalAlignment: Text.AlignRight; text: orderRow.index + 1; color: Theme.t3; font.pixelSize: Theme.small }
                            EngineDot { standing: orderRow.engine === undefined ? "" : Search.standingOf(orderRow.engine) }
                            Label {
                                Layout.fillWidth: true
                                Layout.preferredWidth: 1
                                text: orderRow.title
                                color: Theme.t1
                                font.pixelSize: Theme.px(13)
                                elide: Text.ElideRight
                                HoverHandler { id: orderHover }
                                ToolTip.visible: orderHover.hovered && orderRow.title !== orderRow.modelData
                                ToolTip.delay: Theme.tipDelay
                                ToolTip.text: orderRow.modelData
                            }
                            Label {
                                visible: orderRow.index === 0 || (orderRow.engine !== undefined && Search.standingOf(orderRow.engine) !== "ready")
                                Layout.maximumWidth: 200
                                text: orderRow.index === 0 ? (page.role.value === null ? "omp's choice" : "searches first")
                                      : orderRow.engine === undefined ? "" : Search.keyWords(orderRow.engine)
                                color: Theme.t3
                                font.pixelSize: Theme.small
                                elide: Text.ElideRight
                            }
                            Row {
                                visible: orderRow.index > 0
                                OrderButton {
                                    shape: "arrow-up"
                                    enabled: !page.owner.pending && orderRow.editable && orderRow.at > 0
                                    Accessible.name: orderRow.title + " earlier"
                                    onClicked: page.setOrder(Search.moveInOrder(page.base, orderRow.modelData, -1))
                                }
                                OrderButton {
                                    shape: "arrow-down"
                                    enabled: !page.owner.pending && orderRow.editable && orderRow.at < page.base.length - 1
                                    Accessible.name: orderRow.title + " later"
                                    onClicked: page.setOrder(Search.moveInOrder(page.base, orderRow.modelData, 1))
                                }
                                OrderButton {
                                    shape: "x"
                                    enabled: !page.owner.pending && orderRow.editable
                                    Accessible.name: "Remove " + orderRow.title + " from the order"
                                    onClicked: page.setOrder(page.base.filter((each) => each !== orderRow.modelData))
                                }
                            }
                        }
                    }
                }
            }
            SettingRow.Plain {
                visible: page.listed !== null && page.listed.fallbacksSet
                leftPadding: 0
                enabled: !page.owner.pending
                text: "Back to omp's default fallbacks"
                onClicked: page.setOrder([])
            }
        }
    }
    SettingRow.Field {
        visible: page.listed !== null
        Layout.fillWidth: true
        placeholderText: "Search engines"
        text: page.query
        Accessible.name: "Search engines"
        onTextEdited: page.query = text
    }
    Label {
        visible: page.listed !== null && page.problem !== ""
        Layout.fillWidth: true
        text: page.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
    // The engines by standing, then the chat models that search.
    Flickable {
        SmoothScroll {}
        visible: page.listed !== null
        Layout.fillWidth: true
        Layout.fillHeight: true
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        contentHeight: engineColumn.implicitHeight
        ScrollBar.vertical: AppScrollBar {}
        ColumnLayout {
            id: engineColumn
            width: parent.width
            spacing: 0
            Label {
                visible: page.groups.length === 0 && page.others.length === 0
                Layout.margins: 10
                text: "No engine matches."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
            }
            Repeater {
                model: page.groups
                delegate: ColumnLayout {
                    id: groupBlock
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 0
                    Accessible.role: Accessible.Grouping
                    Accessible.name: modelData.title
                    Label {
                        Layout.leftMargin: 10
                        Layout.topMargin: 8
                        Layout.bottomMargin: 4
                        text: groupBlock.modelData.title
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        font.weight: Font.Medium
                        Accessible.role: Accessible.Heading
                    }
                    Repeater {
                        model: groupBlock.modelData.engines
                        delegate: SearchEngineRow {
                            required property var modelData
                            Layout.fillWidth: true
                            host: page
                            engine: modelData
                        }
                    }
                }
            }
            ColumnLayout {
                visible: page.others.length > 0
                Layout.fillWidth: true
                spacing: 0
                Accessible.role: Accessible.Grouping
                Accessible.name: "Chat models that search"
                T.AbstractButton {
                    id: others
                    Layout.fillWidth: true
                    implicitHeight: contentItem.implicitHeight + 12
                    leftPadding: 10
                    topPadding: 8
                    bottomPadding: 4
                    Accessible.name: "Chat models that search (" + page.others.length + ")"
                    onClicked: page.chatModels = !page.chatModels
                    contentItem: Row {
                        spacing: 6
                        Icon { anchors.verticalCenter: parent.verticalCenter; shape: "chevron-right"; size: 14; rotation: page.othersShown ? 90 : 0; color: others.hovered ? Theme.t2 : Theme.t3 }
                        Label {
                            text: others.Accessible.name
                            color: others.hovered ? Theme.t2 : Theme.t3
                            font.pixelSize: Theme.small
                            font.weight: Font.Medium
                        }
                    }
                }
                Repeater {
                    model: page.othersShown ? page.others : []
                    delegate: Flow {
                        id: otherRow
                        required property var modelData
                        readonly property string selector: page.owner.keyOf(modelData)
                        readonly property int place: page.order.indexOf(selector)
                        Layout.fillWidth: true
                        Layout.leftMargin: 10
                        Layout.rightMargin: 10
                        Layout.topMargin: 4
                        Layout.bottomMargin: 4
                        spacing: 8
                        Label {
                            height: 24
                            verticalAlignment: Text.AlignVCenter
                            text: otherRow.modelData.name
                            color: Theme.t1
                            font.pixelSize: Theme.px(13)
                        }
                        Label {
                            height: 24
                            verticalAlignment: Text.AlignVCenter
                            text: otherRow.selector
                            color: Theme.t3
                            font.family: Theme.mono
                            font.pixelSize: Theme.px(11)
                        }
                        SettingRow.Plain {
                            implicitHeight: 24
                            outlined: true
                            enabled: !page.owner.pending && otherRow.place !== 0
                            text: otherRow.place === 0 ? "Searches first" : "Search with this first"
                            onClicked: page.owner.assign(otherRow.modelData)
                        }
                        SettingRow.Plain {
                            implicitHeight: 24
                            enabled: !page.owner.pending && otherRow.place !== 0
                            text: page.base.includes(otherRow.selector) ? "Remove from the order" : "Add as a fallback"
                            onClicked: page.setOrder(page.base.includes(otherRow.selector)
                                                     ? page.base.filter((each) => each !== otherRow.selector)
                                                     : page.base.concat([otherRow.selector]))
                        }
                    }
                }
            }
        }
    }


    /** A 28 px button of the order's rows (the web's `icon-sm`). */
    component OrderButton: AppButton {
        size: "sm"
        variant: "ghost"
        iconSize: 16
        implicitWidth: 28
        leftPadding: 0
        rightPadding: 0
    }
}
