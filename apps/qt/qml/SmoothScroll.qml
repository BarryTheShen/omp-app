import QtQuick
import "scroll.mjs" as Scroll

// The wheel and touchpad on a list, as Zen scrolls (`scroll.mjs`): a wheel notch moves the aim and the list follows it
// on a spring, notches in a row carrying on its speed; a touchpad follows the fingers, scaled as Zen does, and glides on
// after they lift. Lay it over the Flickable or ListView it scrolls (`flickable`; it takes only the wheel, clicks pass
// to the list). Its own dragging, bar and keys stay.
// `moved(up)` says the reader moved it (up: away from the end); `settled()` when a move or glide ended.
Item {
    id: smooth
    required property Flickable flickable
    /** Pixels a wheel notch moves. */
    property real notchPixels: Scroll.WHEEL_NOTCH_PX
    signal moved(bool up)
    signal settled()

    // "wheel" while a wheel move runs, "glide" after a lift-off, else "".
    property string mode: ""
    // The wheel move's aim and the list's speed on the way to it.
    property real toY: 0
    property real wheelSpeed: 0
    // The glide's speed, and the fingers' recent positions while they move.
    property real glideSpeed: 0
    property var samples: []
    property real fingerY: 0
    // The fingers move on a touchpad (some report no lift-off: 200 ms without a move is one).
    property bool fingers: false
    Timer { id: fingersRest; interval: 200; onTriggered: smooth.fingers = false }
    // Told to the app while this moves (`Motion`): what can wait is drawn once it has settled.
    readonly property bool moves: mode !== "" || fingers
    property bool told: false
    onMovesChanged: tell(moves)
    Component.onDestruction: tell(false)
    function tell(moving) {
        if (moving === told) return
        told = moving
        Motion.moving += moving ? 1 : -1
    }
    // Where this last put the list: a change from elsewhere (older rows read in above) shifts the move with it.
    property real lastY: 0
    property real lastFrame: 0

    function minY() { return flickable.originY - flickable.topMargin }
    function maxY() {
        return Math.max(minY(), flickable.originY + flickable.contentHeight + flickable.bottomMargin - flickable.height)
    }
    function clamp(y) { return Math.min(maxY(), Math.max(minY(), y)) }
    function put(y) {
        const at = clamp(y)
        flickable.contentY = at
        lastY = at
        return at
    }
    function stop() {
        const was = mode
        mode = ""
        if (was !== "") settled()
    }
    // A change of contentY not made here moves the running move's aim by as much.
    function follow() {
        const shift = flickable.contentY - lastY
        if (shift !== 0) {
            toY += shift
            lastY = flickable.contentY
        }
    }

    function wheel(event) {
        const now = Date.now()
        const pixels = event.pixelDelta.y
        const phase = event.phase
        if (pixels !== 0 || phase === Qt.ScrollBegin || phase === Qt.ScrollEnd) {
            touchpad(phase, pixels, now)
            return
        }
        if (event.angleDelta.y === 0) return
        const delta = -event.angleDelta.y / 120 * notchPixels
        // Down at the end with nothing running: nothing to move, and a move there fought a list that keeps itself at
        // its end as it grows (a streaming reply).
        if (delta > 0 && mode === "" && flickable.contentY >= maxY() - 0.5) return
        let speed = 0
        let aim = flickable.contentY
        if (mode === "wheel") {
            follow()
            speed = wheelSpeed
            aim = toY
        } else if (mode === "glide") {
            speed = glideSpeed
        }
        wheelSpeed = speed
        toY = clamp(aim + delta)
        lastY = flickable.contentY
        lastFrame = now
        mode = "wheel"
        moved(delta < 0)
    }

    function touchpad(phase, pixels, now) {
        if (phase === Qt.ScrollBegin) {
            // Fingers down: a glide stops where it is.
            if (mode !== "") mode = ""
            samples = []
            fingerY = flickable.contentY
        }
        if (pixels !== 0) {
            fingers = true
            fingersRest.restart()
            if (mode === "wheel" || mode === "glide") mode = ""
            fingerY = (samples.length === 0 ? flickable.contentY : fingerY) - pixels * Scroll.TOUCHPAD_SCALE
            samples = samples.concat([{ t: now, position: fingerY }]).slice(-12)
            put(fingerY)
            moved(pixels > 0)
        }
        if (phase === Qt.ScrollEnd) {
            const speed = Scroll.liftOffSpeed(samples)
            samples = []
            if (Math.abs(speed) > Scroll.FLING_STOP) {
                glideSpeed = speed
                lastY = flickable.contentY
                lastFrame = now
                mode = "glide"
            } else {
                settled()
            }
        } else if (phase === Qt.NoScrollPhase && pixels !== 0) {
            // A touchpad without phases (X11): no lift-off to glide from; each step ends where it is.
            settled()
        }
    }

    WheelHandler {
        target: null
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        onWheel: (event) => {
            smooth.wheel(event)
            event.accepted = true
        }
    }

    FrameAnimation {
        running: smooth.mode !== ""
        onTriggered: {
            const now = Date.now()
            smooth.follow()
            if (smooth.mode === "wheel") {
                const step = Scroll.springStep(smooth.flickable.contentY - smooth.toY, smooth.wheelSpeed,
                    Math.max(1, now - smooth.lastFrame))
                const want = smooth.toY + step.offset
                const put = smooth.put(want)
                smooth.wheelSpeed = step.speed
                if (step.done || put !== want) smooth.stop()
            } else if (smooth.mode === "glide") {
                const step = Scroll.flingStep(smooth.glideSpeed, Math.max(1, now - smooth.lastFrame))
                const want = smooth.flickable.contentY + step.moved
                const put = smooth.put(want)
                smooth.glideSpeed = step.speed
                if (step.done || put !== want) smooth.stop()
            }
            smooth.lastFrame = now
        }
    }
}
