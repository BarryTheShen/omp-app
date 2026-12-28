import QtQuick
import "omp.mjs" as Omp
import "signin.mjs" as SignIn

// Signing in again from a chat that says a provider is signed out (the web's `signBackIn.ts` and `useStillSignedOut.ts`),
// kept beside the chat's list: a row scrolled away and made anew while its sign-in runs finds it as it was.
QtObject {
    id: back
    required property var session
    /** The provider of the chat's model; "" for none. */
    property string modelProvider: ""
    /** Whether the sign-in a row names (`which`) still is missing; absent until omp said. */
    property var missing: ({})
    /** The provider being signed in to, by its name in the rows; "" for none. */
    property string signing: ""
    /** Why the last sign-in did not go, and whose it was. */
    property string problem: ""
    property string problemOf: ""
    /** Signed in again to the provider called `name`. */
    signal done(string name)

    function which(what) { return what.name + " " + (what.account || "") }
    function know(what, is) {
        const next = Object.assign({}, missing)
        next[which(what)] = is
        missing = next
    }
    /** Asks whether the sign-in still is missing. A chat that cannot say leaves the row as it is. */
    function look(what) {
        const kept = () => know(what, true)
        ask("get_login_providers", {}, (answer) => {
            const provider = SignIn.providerOf(answer.providers, what.name)
            if (provider === undefined) kept()
            else if (what.account) ask("get_provider_accounts", { providerId: provider.id },
                (answer) => know(what, SignIn.stillWithout(answer.accounts, what.account)), kept)
            else know(what, SignIn.stillNobody(provider, modelProvider))
        }, kept)
    }
    /** Signs in to the provider a row calls `name` (its page comes as the chat's question); `goesOn`: its turn is tried again. */
    function signIn(name, goesOn) {
        signing = name
        problemOf = name
        problem = ""
        const over = (words) => {
            signing = ""
            if (words !== "") problem = "Not signed in: " + words
        }
        ask("get_login_providers", {}, (answer) => {
            const provider = SignIn.providerOf(answer.providers, name)
            if (provider === undefined) {
                over("There is no sign-in page for " + name + ": its key is set in Settings, under " + Omp.OMP + ".")
                return
            }
            ask("login", { providerId: provider.id }, (answer) => {
                session.clearSignIn()
                over("")
                if (answer.cancelled === true) return
                session.signedIn(name)
                done(name)
                if (goesOn) session.send("/retry", false)
            }, (words) => { session.clearSignIn(); over(words) })
        }, over)
    }

    // Its questions to the chat's omp, each with what to do with its answer.
    readonly property string prefix: "back-" + Math.random().toString(36).slice(2) + "-"
    property int asked: 0
    readonly property var waiting: ({})
    function ask(method, params, then, fail) {
        const tag = prefix + (++asked)
        waiting[tag] = { then: then, fail: fail }
        session.hostRequest(tag, method, JSON.stringify(params))
    }
    readonly property Connections answers: Connections {
        target: back.session
        function onHostAnswered(tag, failed, answer) {
            const one = back.waiting[tag]
            if (one === undefined) return
            delete back.waiting[tag]
            if (failed) one.fail(answer)
            else one.then(JSON.parse(answer))
        }
        // Another chat in this window: nothing asked before is about it.
        function onChatIdChanged() {
            for (const tag in back.waiting) delete back.waiting[tag]
            back.missing = ({})
            back.signing = ""
            back.problem = ""
        }
    }
}
