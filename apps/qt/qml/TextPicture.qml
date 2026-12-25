import QtQuick
import QtQuick.Controls
import QtQuick.Window
import app.omp.desktop

// A picture of the chat's folder on a line of its own (`mdblocks.mjs` `cutPictures`), as the web's `links/TextPicture.tsx`
// and the phone's `PictureView.tsx`: at its own size, at most as wide as the text and 400 px high; a click opens its file
// as a link does. One seen before is there at once, in a box of its height (`session.showPicture`); another holds a room
// of 200 px, and what is read under it stays where it is when the picture takes its place. One that is not shown says why.
Item {
    id: place
    objectName: "text-picture"
    /** The address as written, its words, and its path in the chat's folder. */
    property string href: ""
    property string alt: ""
    property string path: ""
    /** The MarkdownText it belongs to: its session, folder and links. */
    property var owner: null
    readonly property var session: owner !== null ? owner.session : null
    readonly property string folder: owner !== null ? owner.folder : ""
    readonly property string words: alt !== "" ? alt : path.split("/").pop()
    /** `{url, width, height}` once it is here, and why it is not shown. */
    property var picture: null
    property string why: ""
    /** The folder was asked whether it still is as here, and answered. */
    property bool current: false
    readonly property int tallest: 400
    readonly property int room: 200
    /** As wide as it is, up to the text and to what `tallest` allows. */
    readonly property real wide: picture === null ? 384 : Math.min(picture.width, tallest * picture.width / picture.height)
    implicitWidth: wide
    implicitHeight: box.height

    function ask() {
        picture = null
        why = ""
        current = false
        if (session === null || folder === "" || path === "") return
        const kept = session.showPicture(folder, path)
        if (kept !== "") picture = JSON.parse(kept)
    }
    readonly property string named: folder + "\n" + path
    // Asked before it is laid out: one seen before has its height from the first.
    property bool made: false
    Component.onCompleted: { made = true; ask() }
    onNamedChanged: if (made) ask()
    onSessionChanged: if (made) ask()

    /** What is under a picture that starts above the view's top stays where the reader has it. */
    function holdBelow(change) {
        let view = place.parent
        while (view !== null && !(view instanceof Flickable && view.contentHeight > view.height)) view = view.parent
        const under = () => place.mapToItem(view, 0, box.height).y
        if (view === null || view.follow === true || view.atEnd === true || place.mapToItem(view, 0, 0).y >= 0) return change()
        const before = under()
        change()
        let row = place
        while (row.parent !== view.contentItem) row = row.parent
        Pace.settle(row)
        if (view.forceLayout) view.forceLayout()
        const by = under() - before
        if (by === 0) return
        if (view.go) view.go(view.contentY + by)
        else view.contentY += by
    }
    Connections {
        target: place.session
        function onTextPicture(folder, path, said) {
            if (folder !== place.folder || path !== place.path) return
            const now = JSON.parse(said)
            place.current = true
            if (now.why !== undefined) place.why = now.why
            else {
                place.why = ""
                if (place.picture === null || now.url !== place.picture.url) place.holdBelow(() => { place.picture = now })
            }
        }
        // The line went before the answer came, or was not there yet: a start draws the chat before it.
        function onStateChanged() {
            if (place.session.state !== "connected") return
            if (place.picture === null || place.why !== "") place.ask()
            else if (!place.current) place.session.showPicture(place.folder, place.path)
        }
    }

    AbstractButton {
        id: box
        objectName: "picture-box"
        width: Math.min(place.width, Math.round(place.wide))
        height: place.picture === null ? place.room : Math.round(width * place.picture.height / place.picture.width)
        hoverEnabled: true
        HoverHandler { cursorShape: Qt.PointingHandCursor }
        Accessible.role: Accessible.Button
        Accessible.name: place.words
        Accessible.description: place.why
        onClicked: place.owner.follow(place.href)
        AppTip { visible: box.hovered && place.why === ""; text: "Open " + place.path + " here" }
        background: Rectangle { radius: Theme.boxRadius; color: Theme.card }
        contentItem: Item {
            Image {
                id: drawn
                anchors.fill: parent
                visible: place.why === "" && status === Image.Ready
                source: place.picture !== null ? place.picture.url : ""
                asynchronous: true
                autoTransform: true
                retainWhileLoading: true
                smooth: true
                fillMode: Image.PreserveAspectFit
                // Read at the size it is shown, in steps: a window drawn wider does not read it anew with each pixel.
                sourceSize.width: place.picture === null ? 0
                    : Math.min(place.picture.width, Math.ceil(box.width * Screen.devicePixelRatio / 200) * 200)
            }
            WaitProbe { name: "text: a picture"; screen: "chat"; waiting: place.picture === null && place.why === "" }
            Label {
                id: waits
                visible: !drawn.visible
                anchors.centerIn: parent
                width: parent.width - 32
                text: place.why === "" ? place.words : place.words + "\n" + place.why
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.Wrap
                SequentialAnimation on opacity {
                    running: waits.visible && place.why === ""
                    loops: Animation.Infinite
                    onRunningChanged: if (!running) waits.opacity = 1
                    NumberAnimation { to: 0.45; duration: 800; easing.type: Easing.InOutQuad }
                    NumberAnimation { to: 1; duration: 800; easing.type: Easing.InOutQuad }
                }
            }
        }
    }
}
