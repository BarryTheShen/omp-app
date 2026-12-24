import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/visuals.mjs" as V

// One element of a card's description tree (`CardView.qml`), drawn with the window's own controls as the web draws it
// with its own (`apps/ui/src/visuals/UiCard.tsx`): the closed list's components, text, and an unknown name as a chip
// with its children. Children are drawn by more of these (`Loader`, as a file cannot hold itself).
Item {
    id: node
    /** A tree: a string (text) or `{type, props, children}`. (Not `node`, the root's id: a bare name finds the id first.) */
    property var tree: null
    /** The CardView: gestures go to its program. */
    property var card: null
    readonly property bool isText: typeof tree === "string"
    readonly property var p: tree !== null && !isText ? tree.props : ({})
    readonly property var kids: tree !== null && !isText ? tree.children : []
    readonly property string type: tree === null ? "" : isText ? "#text" : tree.type
    implicitWidth: shown.item !== null ? shown.item.implicitWidth : 0
    implicitHeight: shown.item !== null ? shown.item.implicitHeight : 0

    function text(value) {
        return value === null || value === undefined || typeof value === "object" ? "" : String(value)
    }
    function num(value, fallback) {
        const read = typeof value === "number" ? value : Number(text(value))
        return isFinite(read) ? read : fallback
    }
    /** A list, also one a Repeater handed over as a Qt list. */
    function isList(value) {
        return Array.isArray(value) || (value !== null && typeof value === "object" && typeof value.length === "number")
    }
    function list(value) {
        return Array.isArray(value) ? value : isList(value) ? Array.prototype.slice.call(value) : []
    }
    function option(value) {
        if (value !== null && typeof value === "object" && !isList(value))
            return { label: text(value.label !== undefined ? value.label : value.value), value: text(value.value !== undefined ? value.value : value.label) }
        return { label: text(value), value: text(value) }
    }
    function tone(name) {
        return name === "success" || name === "ok" ? Theme.ok : name === "warning" || name === "warn" ? Theme.warn
            : name === "danger" || name === "error" ? Theme.bad : Theme.accentInk
    }
    function hex(color) {
        const said = String(color)
        return said.length === 9 ? "#" + said.slice(3) : said
    }

    Loader {
        id: shown
        width: node.width
        sourceComponent: ({
            "#text": textRun, Fragment: stack, Card: cardBox, Grid: grid, Row: row, Box: stack, Title: title,
            Text: words, Badge: badge, Stat: stat, Progress: progress, Table: table, List: itemList, KeyValue: pairs,
            Steps: steps, Flow: steps, Callout: callout, Chart: chart, Sparkline: chart, Slider: slider, Toggle: toggle,
            Select: select, Segmented: segmented, Input: input, Button: button, Equation: equation, Code: code, Icon: icon
        })[node.type] || unknown
    }

    // Each child by its index: a Repeater's `modelData` would turn the tree's arrays into Qt lists.
    component Children: Repeater {
        model: node.kids.length
        delegate: Loader {
            required property int index
            Layout.fillWidth: true
            source: "CardNode.qml"
            onLoaded: {
                item.tree = Qt.binding(function () { return node.kids[index] })
                item.card = Qt.binding(function () { return node.card })
            }
        }
    }

    Component {
        id: textRun
        Label {
            text: node.tree
            color: Theme.t1
            wrapMode: Text.Wrap
            font.pixelSize: Theme.body
        }
    }
    Component {
        id: stack
        ColumnLayout {
            spacing: 10
            Children {}
        }
    }
    Component {
        id: cardBox
        Rectangle {
            implicitHeight: cardColumn.implicitHeight + 28
            radius: Theme.boxRadius + 4
            color: Theme.card
            border.color: Theme.l2
            ColumnLayout {
                id: cardColumn
                anchors.fill: parent
                anchors.margins: 14
                spacing: 10
                Label {
                    visible: text !== ""
                    text: node.text(node.p.title)
                    color: Theme.t1
                    font.pixelSize: Theme.body + 1
                    font.weight: Font.DemiBold
                }
                Label {
                    visible: text !== ""
                    text: node.text(node.p.subtitle)
                    color: Theme.t3
                    font.pixelSize: Theme.small
                }
                Children {}
            }
        }
    }
    Component {
        id: grid
        GridLayout {
            columns: Math.max(1, Math.min(node.width < 520 ? 2 : 6, node.num(node.p.columns, 2)))
            columnSpacing: 10
            rowSpacing: 10
            Children {}
        }
    }
    Component {
        id: row
        Flow {
            spacing: 10
            Repeater {
                model: node.kids.length
                delegate: Loader {
                    required property int index
                    source: "CardNode.qml"
                    onLoaded: {
                        item.tree = Qt.binding(function () { return node.kids[index] })
                        item.card = Qt.binding(function () { return node.card })
                    }
                }
            }
        }
    }
    Component {
        id: title
        Label {
            text: node.kids.filter(function (kid) { return typeof kid === "string" }).join("")
            color: Theme.t1
            wrapMode: Text.Wrap
            font.pixelSize: Theme.body + 1
            font.weight: Font.DemiBold
        }
    }
    Component {
        id: words
        Label {
            text: node.kids.filter(function (kid) { return typeof kid === "string" }).join("")
            color: node.p.muted ? Theme.t3 : Theme.t1
            wrapMode: Text.Wrap
            font.pixelSize: node.p.size === "small" ? Theme.small : node.p.size === "large" ? Theme.body + 3 : Theme.body
            font.weight: node.p.weight === "bold" || node.p.weight === "semibold" ? Font.DemiBold : Font.Normal
        }
    }
    Component {
        id: badge
        Item {
            implicitWidth: badgeLabel.implicitWidth + 16
            implicitHeight: badgeLabel.implicitHeight + 4
            Rectangle {
                width: parent.implicitWidth
                height: parent.implicitHeight
                radius: height / 2
                color: Theme.l2
            }
            Label {
                id: badgeLabel
                anchors.centerIn: parent
                text: node.kids.filter(function (kid) { return typeof kid === "string" }).join("")
                color: node.p.tone ? node.tone(node.p.tone) : Theme.t1
                font.pixelSize: Theme.small - 0.5
            }
        }
    }
    Component {
        id: stat
        Rectangle {
            implicitHeight: statColumn.implicitHeight + 20
            radius: Theme.boxRadius
            color: "transparent"
            border.color: Theme.l2
            ColumnLayout {
                id: statColumn
                anchors.fill: parent
                anchors.margins: 10
                spacing: 2
                Label { text: node.text(node.p.label); color: Theme.t3; font.pixelSize: Theme.small }
                Label {
                    text: node.text(node.p.value) + (node.p.unit ? " " + node.text(node.p.unit) : "")
                    color: Theme.t1
                    font.pixelSize: 22
                    font.weight: Font.DemiBold
                }
                Label {
                    visible: node.p.delta !== undefined && node.p.delta !== null
                    text: node.text(node.p.delta)
                    color: node.text(node.p.delta).indexOf("-") === 0 ? Theme.bad : Theme.ok
                    font.pixelSize: Theme.small
                }
            }
        }
    }
    Component {
        id: progress
        ColumnLayout {
            readonly property real share: Math.min(1, Math.max(0, node.num(node.p.value, 0) / (node.num(node.p.max, 100) || 1)))
            spacing: 4
            RowLayout {
                visible: node.p.label !== undefined
                Layout.fillWidth: true
                Label { Layout.fillWidth: true; text: node.text(node.p.label); color: Theme.t1; font.pixelSize: Theme.small + 0.5 }
                Label { text: Math.round(parent.parent.share * 100) + "%"; color: Theme.t3; font.pixelSize: Theme.small }
            }
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: 6
                radius: 3
                color: Theme.l2
                Rectangle {
                    width: parent.width * parent.parent.share
                    height: parent.height
                    radius: 3
                    color: Theme.accentInk
                }
            }
        }
    }
    Component {
        id: table
        GridLayout {
            readonly property var heads: node.list(node.p.columns).map(node.text)
            readonly property var cells: node.list(node.p.rows).reduce(function (all, each) { return all.concat(node.list(each).map(node.text)) }, [])
            columns: Math.max(1, heads.length || (node.list(node.p.rows)[0] || []).length)
            columnSpacing: 16
            rowSpacing: 4
            Repeater {
                model: parent.heads
                Label { required property var modelData; text: modelData; color: Theme.t3; font.pixelSize: Theme.small; font.weight: Font.DemiBold }
            }
            Repeater {
                model: parent.cells
                Label { required property var modelData; text: modelData; color: Theme.t1; font.pixelSize: Theme.small + 0.5 }
            }
        }
    }
    Component {
        id: itemList
        ColumnLayout {
            spacing: 2
            Repeater {
                model: node.list(node.p.items)
                Label {
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    text: (node.p.ordered ? (index + 1) + ". " : "\u2022 ") + node.text(modelData)
                    color: Theme.t1
                    wrapMode: Text.Wrap
                    font.pixelSize: Theme.body
                }
            }
            Children {}
        }
    }
    Component {
        id: pairs
        ColumnLayout {
            spacing: 4
            Repeater {
                model: node.list(node.p.items)
                RowLayout {
                    required property var modelData
                    Layout.fillWidth: true
                    readonly property var pair: node.isList(modelData) ? [node.text(modelData[0]), node.text(modelData[1])]
                        : modelData !== null && typeof modelData === "object"
                            ? [node.text(modelData.key !== undefined ? modelData.key : modelData.label), node.text(modelData.value)]
                            : [node.text(modelData), ""]
                    Label { Layout.fillWidth: true; text: parent.pair[0]; color: Theme.t3; font.pixelSize: Theme.body }
                    Label { text: parent.pair[1]; color: Theme.t1; font.pixelSize: Theme.body }
                }
            }
        }
    }
    Component {
        id: steps
        ColumnLayout {
            readonly property int current: node.num(node.p.current, -1)
            spacing: 8
            Repeater {
                model: node.list(node.p.items)
                RowLayout {
                    required property var modelData
                    required property int index
                    readonly property var record: modelData !== null && typeof modelData === "object" && !node.isList(modelData) ? modelData : null
                    readonly property string stage: parent.current < 0 ? "" : index < parent.current ? "done" : index === parent.current ? "current" : "next"
                    Layout.fillWidth: true
                    spacing: 10
                    Rectangle {
                        Layout.alignment: Qt.AlignTop
                        implicitWidth: 21
                        implicitHeight: 21
                        radius: 10.5
                        color: parent.stage === "current" ? Theme.accentInk : "transparent"
                        border.color: parent.stage === "done" ? Theme.ok : parent.stage === "current" ? Theme.accentInk : Theme.l3
                        Label {
                            anchors.centerIn: parent
                            text: parent.parent.stage === "done" ? "\u2713" : String(parent.parent.index + 1)
                            color: parent.parent.stage === "current" ? Theme.page : parent.parent.stage === "done" ? Theme.ok : Theme.t1
                            font.pixelSize: Theme.small - 1
                        }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 2
                        Label {
                            Layout.fillWidth: true
                            text: parent.parent.record !== null ? node.text(parent.parent.record.title !== undefined ? parent.parent.record.title : parent.parent.record.label) : node.text(parent.parent.modelData)
                            color: parent.parent.stage === "next" ? Theme.t3 : Theme.t1
                            wrapMode: Text.Wrap
                            font.pixelSize: Theme.body
                            font.weight: Font.Medium
                        }
                        Label {
                            visible: text !== ""
                            Layout.fillWidth: true
                            text: parent.parent.record !== null ? node.text(parent.parent.record.detail !== undefined ? parent.parent.record.detail : parent.parent.record.description) : ""
                            color: Theme.t3
                            wrapMode: Text.Wrap
                            font.pixelSize: Theme.small
                        }
                    }
                }
            }
        }
    }
    Component {
        id: callout
        Rectangle {
            implicitHeight: calloutColumn.implicitHeight + 20
            radius: 6
            color: Theme.card
            Rectangle { width: 3; height: parent.height; radius: 1.5; color: node.tone(node.p.tone) }
            ColumnLayout {
                id: calloutColumn
                anchors.fill: parent
                anchors.margins: 10
                anchors.leftMargin: 14
                spacing: 4
                Label { visible: text !== ""; text: node.text(node.p.title); color: Theme.t1; font.weight: Font.DemiBold; font.pixelSize: Theme.body }
                Children {}
            }
        }
    }
    Component {
        id: chart
        Item {
            readonly property var drawn: {
                const session = node.card !== null ? node.card.session : null
                if (session === null) return null
                let chart = null
                if (node.type === "Sparkline") {
                    const values = node.list(node.p.values).filter(function (v) { return typeof v === "number" && isFinite(v) })
                    if (values.length < 2) return null
                    chart = { kind: "line", labels: values.map(function (_, i) { return String(i + 1) }), series: [{ name: "", values: values }] }
                } else {
                    const labels = node.list(node.p.labels).map(node.text)
                    const series = node.list(node.p.series).filter(function (s) { return s !== null && typeof s === "object" && !node.isList(s) })
                        .map(function (s) { return { name: node.text(s.name), values: node.list(s.values).map(function (v) { return typeof v === "number" ? v : null }), unit: node.text(node.p.unit) || undefined } })
                    if (labels.length === 0 || series.length === 0) return null
                    chart = { kind: node.text(node.p.kind) === "line" ? "line" : "bar", labels: labels, series: series }
                }
                const svg = V.chartSvg(chart, { series: [node.hex(Theme.accentInk), node.hex(Theme.ok), node.hex(Theme.warn), node.hex(Theme.live)],
                    text: node.hex(Theme.t1), muted: node.hex(Theme.t3), grid: node.hex(Theme.t4), font: Theme.sans }).replace(/--d:-?\d+;/g, "")
                const said = session.svgImage(svg)
                return said === "" ? null : JSON.parse(said)
            }
            visible: drawn !== null
            implicitWidth: drawn !== null ? Math.min(node.width, drawn.width) : 0
            implicitHeight: drawn !== null ? implicitWidth * drawn.height / drawn.width : 0
            // An Image's own implicit size is its picture's: it sits in an Item of the size wanted.
            Image {
                width: parent.implicitWidth
                height: parent.implicitHeight
                source: parent.drawn !== null ? parent.drawn.url : ""
                fillMode: Image.PreserveAspectFit
                sourceSize: Qt.size(width * 2, height * 2)
            }
        }
    }
    Component {
        id: slider
        ColumnLayout {
            spacing: 2
            RowLayout {
                Layout.fillWidth: true
                Label { Layout.fillWidth: true; text: node.text(node.p.label); color: Theme.t1; font.pixelSize: Theme.small + 0.5 }
                Label { text: node.text(node.p.value) + (node.p.unit ? " " + node.text(node.p.unit) : ""); color: Theme.t3; font.pixelSize: Theme.small }
            }
            // As the web's range input with the accent colour: the track filled up to the knob.
            Slider {
                id: range
                Layout.fillWidth: true
                from: node.num(node.p.min, 0)
                to: node.num(node.p.max, 100)
                stepSize: node.num(node.p.step, 1)
                snapMode: Slider.SnapAlways
                value: node.num(node.p.value, 0)
                implicitHeight: 20
                padding: 0
                // On a step, as the web's input gives it (Qt snaps the knob, not always the value it reports).
                onMoved: {
                    const step = stepSize > 0 ? stepSize : 1
                    const places = (String(step).split(".")[1] || "").length
                    const stepped = Math.min(to, Math.max(from, from + Math.round((value - from) / step) * step))
                    node.card.call(node.p.onChange, [Number(stepped.toFixed(places))])
                }
                background: Rectangle {
                    x: range.leftPadding
                    y: range.topPadding + range.availableHeight / 2 - height / 2
                    width: range.availableWidth
                    height: 4
                    radius: 2
                    color: Theme.l2
                    Rectangle {
                        width: range.visualPosition * parent.width
                        height: parent.height
                        radius: 2
                        color: Theme.accentInk
                    }
                }
                handle: Rectangle {
                    x: range.leftPadding + range.visualPosition * (range.availableWidth - width)
                    y: range.topPadding + range.availableHeight / 2 - height / 2
                    implicitWidth: 16
                    implicitHeight: 16
                    radius: 8
                    color: Theme.accentInk
                    border.color: Theme.page
                    border.width: 2
                }
            }
        }
    }
    Component {
        id: toggle
        RowLayout {
            spacing: 8
            AppSwitch { checked: node.p.value === true; onToggled: node.card.call(node.p.onChange, [checked]) }
            Label { text: node.text(node.p.label); color: Theme.t1; font.pixelSize: Theme.body }
        }
    }
    Component {
        id: select
        ColumnLayout {
            spacing: 4
            Label { visible: text !== ""; text: node.text(node.p.label); color: Theme.t1; font.pixelSize: Theme.small + 0.5 }
            AppSelect {
                readonly property var options: node.list(node.p.options).map(node.option)
                model: options.map(function (o) { return o.label })
                currentIndex: Math.max(0, options.map(function (o) { return o.value }).indexOf(node.text(node.p.value)))
                onActivated: function (index) { node.card.call(node.p.onChange, [options[index].value]) }
            }
        }
    }
    Component {
        id: segmented
        Row {
            spacing: 2
            Repeater {
                model: node.list(node.p.options).map(node.option)
                AppButton {
                    required property var modelData
                    variant: node.text(node.p.value) === modelData.value ? "secondary" : "ghost"
                    size: "sm"
                    text: modelData.label
                    onClicked: node.card.call(node.p.onChange, [modelData.value])
                }
            }
        }
    }
    Component {
        id: input
        ColumnLayout {
            spacing: 4
            Label { visible: text !== ""; text: node.text(node.p.label); color: Theme.t1; font.pixelSize: Theme.small + 0.5 }
            AppField {
                Layout.fillWidth: true
                text: node.text(node.p.value)
                placeholderText: node.text(node.p.placeholder)
                onTextEdited: node.card.call(node.p.onChange, [text])
            }
        }
    }
    Component {
        id: button
        AppButton {
            variant: node.p.tone === "primary" ? "default" : "outline"
            size: "sm"
            text: node.text(node.p.label) || node.kids.filter(function (kid) { return typeof kid === "string" }).join("")
            onClicked: node.card.call(node.p.onPress, [])
        }
    }
    Component {
        id: equation
        Item {
            readonly property var drawn: {
                const session = node.card !== null ? node.card.session : null
                const tex = node.text(node.p.tex) || node.kids.filter(function (kid) { return typeof kid === "string" }).join("")
                if (session === null || tex === "") return null
                const said = session.equation(tex, node.p.display !== false, node.hex(Theme.t1), Theme.body, 0)
                return said === "" ? null : JSON.parse(said)
            }
            implicitWidth: drawn !== null ? Math.ceil(drawn.width) : 0
            implicitHeight: drawn !== null ? Math.ceil(drawn.height) : 0
            Image {
                width: parent.implicitWidth
                height: parent.implicitHeight
                source: parent.drawn !== null ? parent.drawn.url : ""
                sourceSize: Qt.size(width * 2, height * 2)
            }
        }
    }
    Component {
        id: code
        Rectangle {
            implicitHeight: codeLabel.implicitHeight + 16
            radius: Theme.boxRadius
            color: Theme.card
            Label {
                id: codeLabel
                anchors.fill: parent
                anchors.margins: 8
                text: node.text(node.p.text) || node.kids.filter(function (kid) { return typeof kid === "string" }).join("")
                color: Theme.t1
                font.family: Theme.mono
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
    }
    Component {
        id: icon
        Icon {
            readonly property var shapes: ({ check: "check", info: "circle-dot", clock: "clock", file: "file", folder: "folder", link: "link-2" })
            shape: shapes[node.text(node.p.name).toLowerCase()] || "circle"
            size: 16
            color: Theme.t3
        }
    }
    Component {
        id: unknown
        Flow {
            spacing: 6
            Rectangle {
                width: chip.implicitWidth + 12
                height: chip.implicitHeight + 4
                radius: 6
                color: "transparent"
                border.color: Theme.l3
                Label { id: chip; anchors.centerIn: parent; text: node.type; color: Theme.t3; font.family: Theme.mono; font.pixelSize: Theme.small - 1 }
            }
            Repeater {
                model: node.kids.length
                delegate: Loader {
                    required property int index
                    source: "CardNode.qml"
                    onLoaded: {
                        item.tree = Qt.binding(function () { return node.kids[index] })
                        item.card = Qt.binding(function () { return node.card })
                    }
                }
            }
        }
    }
}
