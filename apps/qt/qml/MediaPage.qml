import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia
import app.omp.desktop
import "voice.mjs" as Voice

// A sound or a video of the Files panel (`FileViewer.qml`), played by Qt Multimedia from the copy on this computer: the
// picture as large as there is room, under it the place, play and pause, the time and how loud. Space plays and pauses, the
// arrows go five seconds back and forth. It plays only when asked to; it pauses once it is out of sight, where nothing
// would show what sounds, and as a recording begins, which would hear it.
FocusScope {
    id: media
    required property url source
    property string name: ""
    property bool video: false
    /** How loud, kept by the viewer for the next one: `{loud: 0–1, muted}`. */
    required property QtObject sound
    /** Qt cannot play it. */
    property bool failed: false
    readonly property bool playing: player.playbackState === MediaPlayer.PlayingState
    readonly property real place: player.position
    readonly property real length: player.duration

    function toggle() {
        if (playing) player.pause()
        else player.play()
    }
    function goTo(ms) { player.position = Math.max(0, Math.min(player.duration, ms)) }
    // Only one that plays: paused before it is read, it would not show its first picture.
    function hush() { if (playing) player.pause() }
    onVisibleChanged: if (!visible) hush()
    Connections {
        target: Recording.voice
        function onPhaseChanged() {
            if (Recording.voice.phase === "starting" || Recording.voice.phase === "recording") hush()
        }
    }

    MediaPlayer {
        id: player
        source: media.source
        videoOutput: media.video ? picture : null
        audioOutput: AudioOutput {
            // The ear hears a half as much less than half as loud.
            volume: media.sound.loud * media.sound.loud
            muted: media.sound.muted
        }
        // No binding: it came back over the place just pressed before the slider told of it.
        onPositionChanged: if (!at.pressed && !seek.running) at.value = player.position
        onErrorOccurred: media.failed = true
        onMediaStatusChanged: {
            if (mediaStatus === MediaPlayer.InvalidMedia) media.failed = true
            else if (mediaStatus === MediaPlayer.LoadedMedia && playbackState === MediaPlayer.StoppedState) {
                if (!hasAudio && !hasVideo) media.failed = true
                // Its first picture shows.
                else if (hasVideo) pause()
            }
        }
    }

    Keys.onPressed: (event) => {
        if (event.key === Qt.Key_Space) { if (!event.isAutoRepeat) toggle() }
        else if (event.key === Qt.Key_Left) goTo(player.position - 5000)
        else if (event.key === Qt.Key_Right) goTo(player.position + 5000)
        else return
        event.accepted = true
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 8
        spacing: 4
        VideoOutput {
            id: picture
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: media.video
            // Its last picture stays at the end.
            endOfStreamPolicy: VideoOutput.KeepLastFrame
            Accessible.role: Accessible.Graphic
            Accessible.name: media.name
            TapHandler {
                onTapped: {
                    play.forceActiveFocus(Qt.MouseFocusReason)
                    media.toggle()
                }
            }
        }
        AppSlider {
            id: at
            Layout.fillWidth: true
            enabled: player.seekable
            to: Math.max(1, player.duration)
            // No step: a press would go to the nearest one.
            Keys.onLeftPressed: media.goTo(player.position - 5000)
            Keys.onRightPressed: media.goTo(player.position + 5000)
            Accessible.name: "Place"
            Accessible.description: time.text
            onMoved: if (!seek.running) seek.start()
            onPressedChanged: if (!pressed && seek.running) seek.triggered()
            // Dragged, it asks for each place in passing no more often than this.
            Timer { id: seek; interval: 120; onTriggered: media.goTo(at.value) }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 4
            PanelButton {
                id: play
                focus: true
                shape: media.playing ? "pause" : "play"
                tip: media.playing ? "Pause" : "Play"
                onClicked: media.toggle()
            }
            Label {
                id: time
                Layout.fillWidth: true
                text: Voice.clock(player.position) + " / " + Voice.clock(player.duration)
                color: Theme.t2
                font.pixelSize: Theme.px(12)
                font.features: ({ "tnum": 1 })
            }
            PanelButton {
                shape: media.sound.muted ? "volume-x" : "volume-2"
                tip: media.sound.muted ? "Unmute" : "Mute"
                onClicked: media.sound.muted = !media.sound.muted
            }
            AppSlider {
                id: loudness
                Layout.preferredWidth: 72
                stepSize: 0.1
                value: media.sound.loud
                Accessible.name: "How loud"
                onMoved: {
                    media.sound.loud = value
                    media.sound.muted = false
                }
            }
        }
        Item { visible: !media.video; Layout.fillHeight: true }
    }
}
