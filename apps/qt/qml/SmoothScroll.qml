import QtQuick
import "scroll.mjs" as Scroll

// The wheel and touchpad on a list, as Zen scrolls (`scroll.mjs`): a wheel notch moves smoothly and a notch during a
// move carries on from its speed; a touchpad follows the fingers and glides on after they lift. Lay it over the
// Flickable or ListView it scrolls (`flickable`; it takes only the wheel, clicks pass to the list). Its own dragging, bar and keys stay.
// `moved(up)` says the reader moved it (up: away from the end); `settled()` when a move or glide ended.
Item {
    id: smooth
    required property Flickable flickable
    /** Pixels a wheel notch moves (3 lines). */
    property real notchPixels: 72
    signal moved(bool up)
    signal settled()

    // "wheel" while a wheel move runs, "glide" after a lift-off, else "".
    property string mode: ""
    // The wheel move: from where, at what speed, to where, for how long, since when; the last notches' times.
    property real fromY: 0
    property real fromSpeed: 0
    property real toY: 0
    property real duration: 0
    property real startedAt: 0
    property var notchTimes: []
    // The glide's speed, and the fingers' recent positions while they move.
    property real glideSpeed: 0
    property var samples: []
    property real fingerY: 0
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
    // A change of contentY not made here moves the running move's ends by as much.
    function follow() {
        const shift = flickable.contentY - lastY
        if (shift !== 0) {
            fromY += shift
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
        let at = flickable.contentY
        let speed = 0
        let aim = at
        if (mode === "wheel") {
            follow()
            const now_ = Scroll.wheelAt(fromY, fromSpeed, toY, duration, now - startedAt)
            at = now_.position
            speed = now_.speed
            aim = toY
        } else if (mode === "glide") {
            speed = glideSpeed
        }
        const times = (mode === "wheel" ? notchTimes : []).concat([now]).slice(-4)
        notchTimes = times
        fromY = at
        fromSpeed = speed
        toY = clamp(aim + delta)
        duration = Scroll.wheelDuration(times)
        startedAt = now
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
            if (mode === "wheel" || mode === "glide") mode = ""
            fingerY = (samples.length === 0 ? flickable.contentY : fingerY) - pixels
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
                const at = Scroll.wheelAt(smooth.fromY, smooth.fromSpeed, smooth.toY, smooth.duration, now - smooth.startedAt)
                const put = smooth.put(at.position)
                if (at.done || (put !== at.position)) smooth.stop()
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
