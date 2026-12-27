import QtQuick
import "scroll.mjs" as Scroll

// The wheel and touchpad on a list, as Zen scrolls (`scroll.mjs`): a wheel notch moves the aim and the list follows it
// on a spring, notches in a row carrying on its speed; a touchpad follows the fingers, scaled as Zen does, and glides on
// after they lift. Every list and page that scrolls up and down has one: with Qt's own wheel a list glides on by itself
// after a notch, and a press meanwhile only stops it, so the row pressed right after scrolling did not open (the tests'
// robot, 2026-12-23). Declared in a ListView or Flickable without more it scrolls that one; over a ScrollView it is laid
// by name (`flickable`). It takes only the wheel, clicks pass to the list. Its own dragging, bar and keys stay.
// `moved(up)` says the reader moved it (up: away from the end); `settled()` when a move or glide ended.
Item {
    id: smooth
    property Flickable flickable: null
    Component.onCompleted: {
        Motion.lists.push(smooth)
        if (flickable !== null) return
        // Declared in a list, it lies over the list, not in what the list scrolls.
        let list = parent
        while (list !== null && !(list instanceof Flickable)) list = list.parent
        parent = list
        anchors.fill = list
        z = 10
        flickable = list
    }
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
    Component.onDestruction: {
        tell(false)
        const at = Motion.lists.indexOf(smooth)
        if (at !== -1) Motion.lists.splice(at, 1)
    }
    /** Whether a move of `delta` px (down when positive) moves the list at all. */
    function canMove(delta) {
        return flickable !== null && visible && (delta > 0 ? flickable.contentY < maxY() - 0.5 : flickable.contentY > minY() + 0.5)
    }
    /** A list in this one, under `scene` (the pointer, in the window), that can move by `delta`: it moves first, and this
     *  one once it is at its end. (Found by place: a hover handler here took the hover from the rows under it.) */
    function inner(delta, scene) {
        return Motion.lists.find((each) => each !== smooth && each.canMove(delta) && lies(each) && under(each, scene))
    }
    function lies(each) {
        for (let up = each.parent; up !== null; up = up.parent) if (up === smooth.flickable) return true
        return false
    }
    function under(each, scene) {
        const at = each.mapFromItem(null, scene.x, scene.y)
        return at.x >= 0 && at.y >= 0 && at.x < each.width && at.y < each.height
    }
    /** The wheel turned sideways, or with Shift, moves what is wider than its place under it (`SideScroll`), or the list
     *  itself; false when neither is, or it was turned up or down. */
    function sideways(event, scene) {
        const across = (turn) => turn.x === 0 && (event.modifiers & Qt.ShiftModifier) ? turn.y : Math.abs(turn.x) > Math.abs(turn.y) ? turn.x : 0
        const by = across(event.pixelDelta) * Scroll.TOUCHPAD_SCALE || across(event.angleDelta) / 120 * notchPixels
        if (by === 0 || flickable === null) return false
        const wide = (list) => list !== null && list.visible && list.contentWidth > list.width
        const side = Motion.sides.find((each) => wide(each.flickable) && lies(each) && under(each.flickable, scene))
        const list = side !== undefined ? side.flickable : wide(flickable) ? flickable : null
        if (list === null) return false
        list.contentX = Math.max(0, Math.min(list.contentWidth - list.width, list.contentX - by))
        return true
    }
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

    /** Takes the wheel, turned at `scene`; false when it is another list's to take. */
    function wheel(event, scene) {
        if (sideways(event, scene)) return true
        const now = Date.now()
        const pixels = event.pixelDelta.y
        const phase = event.phase
        const down = -(pixels !== 0 ? pixels : event.angleDelta.y)
        if (down !== 0) {
            const first = inner(down, scene)
            if (first !== undefined) return first.wheel(event, scene)
            // At its end with nothing running: the list around it, if there is one, moves on.
            if (!moves && !canMove(down)) return false
        }
        if (pixels !== 0 || phase === Qt.ScrollBegin || phase === Qt.ScrollEnd) {
            touchpad(phase, pixels, now)
            return true
        }
        if (event.angleDelta.y === 0) return true
        const delta = -event.angleDelta.y / 120 * notchPixels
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
        return true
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
        id: turned
        target: null
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        onWheel: (event) => {
            event.accepted = smooth.flickable !== null && smooth.wheel(event, turned.point.scenePosition)
        }
    }

    // A press stops the list where it is: moving on, it carried the row away from under the pointer before the button came
    // up, and the press opened nothing. It goes on to what lies there.
    PointHandler {
        acceptedButtons: Qt.AllButtons
        onActiveChanged: if (active) smooth.stop()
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
