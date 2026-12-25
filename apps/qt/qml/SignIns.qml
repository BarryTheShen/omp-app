pragma Singleton
import QtQuick
import "signin.mjs" as SignIn

// When the providers' sign-ins end, as the server says it, and the warnings put off on this computer (the web's
// `signInSoon.ts`): one for the app, so that a chat's Later or a new sign-in takes the words out of every other one.
Item {
    id: signIns
    readonly property string told: Boxes.session === null ? "" : Boxes.session.signInEnds
    readonly property var ends: told === "" ? [] : JSON.parse(told)
    property var putOff: null
    /** The words count days, then hours. */
    property real now: Date.now()
    onEndsChanged: now = Date.now()
    Timer { interval: 600000; repeat: true; running: signIns.ends.length > 0; onTriggered: signIns.now = Date.now() }

    /** When the sign-in to a provider (omp's id) ends; undefined for one that does not say. */
    function endOf(provider) {
        const end = ends.find((each) => each.provider === provider)
        return end === undefined ? undefined : end.endsAt
    }
    /** That it ends within days, `{provider, name, left, warning}`; null while it does not, or was put off. */
    function soon(provider) {
        const end = ends.find((each) => each.provider === provider)
        if (end === undefined) return null
        const given = putOff === null ? JSON.parse(Boxes.session.signInsPutOff() || "{}") : putOff
        const warning = SignIn.signInWarning(end.endsAt, now, given[provider])
        return warning === null ? null
            : { provider: provider, name: end.name, left: SignIn.signInEndsIn(end.endsAt, now), warning: warning }
    }
    function keep(provider, warning) {
        const next = Object.assign({}, putOff === null ? JSON.parse(Boxes.session.signInsPutOff() || "{}") : putOff)
        next[provider] = warning
        putOff = next
        Boxes.session.keepSignInsPutOff(JSON.stringify(next))
    }
    /** Says it again only as the end is a day off. */
    function later(soon) { keep(soon.provider, soon.warning) }
    /** Signed in again: the server has the new end some seconds later, and nothing is said until then. */
    function done(soon) { keep(soon.provider, Object.assign({}, soon.warning, { before: 0 })) }
}
