import QtQuick
import QtTest

// `MediaPage`: sound and video with their controls. They play when asked, not out of sight, and not into a recording.
Item {
    id: window
    width: 400
    height: 300
    QtObject { id: level; property real loud: 1; property bool muted: false }
    Component { id: made; MediaPage { anchors.fill: window; sound: level } }
    TestCase {
        name: "MediaPage"
        when: windowShown
        function find(item, is) {
            for (const child of item.children) {
                if (is(child)) return child
                const under = find(child, is)
                if (under !== null) return under
            }
            return null
        }
        function named(page, name) { return find(page, (each) => each.Accessible.name === name) }
        function open(file, video) {
            const page = createTemporaryObject(made, window, { source: Qt.resolvedUrl("media/" + file), name: file, video: video })
            tryVerify(() => page.failed || page.length > 0, 5000)
            return page
        }
        function test_aSoundPlaysAndPauses() {
            const page = open("tone.wav", false)
            verify(!page.failed && !page.playing)
            fuzzyCompare(page.length, 3000, 100)
            verify(find(page, (each) => each.text === "0:00 / 0:03") !== null)
            mouseClick(named(page, "Play"))
            tryCompare(page, "playing", true)
            keyClick(Qt.Key_Space)
            tryCompare(page, "playing", false)
        }
        function test_itPausesOutOfSightAndForARecording() {
            const page = open("tone.wav", false)
            page.toggle()
            tryCompare(page, "playing", true)
            window.visible = false
            tryCompare(page, "playing", false)
            window.visible = true
            wait(100)
            verify(!page.playing)
            page.toggle()
            tryCompare(page, "playing", true)
            Recording.voice.phase = "recording"
            tryCompare(page, "playing", false)
            Recording.voice.phase = "idle"
        }
        function test_howLoudIsKeptForTheNext() {
            const page = open("tone.wav", false)
            mouseClick(named(page, "Mute"))
            verify(level.muted)
            verify(named(page, "Unmute") !== null)
            const loud = named(page, "How loud")
            loud.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Left)
            fuzzyCompare(level.loud, 0.9, 0.001)
            verify(!level.muted)
            fuzzyCompare(named(open("tone.wav", false), "How loud").value, 0.9, 0.001)
        }
        function test_aVideoShowsItsFirstPictureAndPlaysAtAPress() {
            const page = open("film.avi", true)
            verify(!page.failed)
            // The picture itself is not drawn without a graphics card: that one has come is told by its size.
            const picture = find(page, (each) => each.videoSink !== undefined)
            tryVerify(() => picture.sourceRect.width === 32 && picture.contentRect.width > 300, 5000, "its first picture")
            verify(!page.playing)
            mouseClick(window, 200, 120)
            tryCompare(page, "playing", true)
            keyClick(Qt.Key_Space)
            tryCompare(page, "playing", false)
            const place = named(page, "Place")
            mouseClick(place, place.width * 0.8, place.height / 2)
            tryVerify(() => page.place > 2000 && page.place < 2800)
            keyClick(Qt.Key_Left)
            tryCompare(page, "place", 0)
        }
        function test_whatCannotBePlayedIsSaid() {
            tryCompare(open("../tst_mediapage.qml", false), "failed", true)
            tryCompare(open("none.mp3", false), "failed", true)
        }
    }
}
