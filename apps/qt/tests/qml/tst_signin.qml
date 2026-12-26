import QtQuick
import QtTest

// A chat nobody is signed in for (`SignedOutRow`, `SignBack`), and a sign-in's page (`SignInPage`).
Item {
    id: window
    width: 700
    height: 600

    // A chat whose omp answers when the test says so.
    QtObject {
        id: chat
        property string server: "https://app.example.com"
        property string chatId: "one"
        property var asked: []
        property var sent: []
        property var said: []
        signal hostAnswered(string tag, bool failed, string answer)
        signal portAnswered(string tag, bool failed, string answer)
        function hostRequest(tag, method, params) { asked = asked.concat([{ tag: tag, method: method, params: JSON.parse(params) }]) }
        function portCall(tag, port, method, args) { asked = asked.concat([{ tag: tag, method: port + "." + method }]) }
        function keptAnswer() { return "" }
        function clearSignIn() {}
        function signedIn(name) { said = said.concat([name]) }
        function send(text) { sent = sent.concat([text]) }
        /** Answers the question of `method` that still waits. */
        function answer(method, result) {
            const at = asked.findIndex((one) => one.method === method)
            if (at < 0) return false
            const one = asked[at]
            asked = asked.filter((_, index) => index !== at)
            if (method.startsWith("A0")) portAnswered(one.tag, false, JSON.stringify(result))
            else hostAnswered(one.tag, false, JSON.stringify(result))
            return true
        }
    }
    readonly property var session: chat
    readonly property var claude: ({ id: "anthropic", name: "Anthropic (Claude Pro/Max)", authenticated: false })
    readonly property var gone: ({ name: "Claude", account: null, title: "Claude is signed out", text: "Sign in." })

    SignBack { id: again; session: chat; modelProvider: "anthropic" }
    Component {
        id: aRow
        SignedOutRow { width: 600; what: window.gone; back: again }
    }
    Component {
        id: aPage
        SignInPage { width: 600; Text { objectName: "box"; text: "the box" } }
    }

    TestCase {
        name: "SignIn"
        when: windowShown
        property var row: null

        function init() {
            chat.asked = []; chat.sent = []; chat.said = []; again.missing = ({}); again.signing = ""; again.problem = ""
        }
        function under(item, wanted) {
            const all = item.children || []
            for (let i = 0; i < all.length; i++) {
                if (all[i].visible && wanted(all[i])) return all[i]
                const found = all[i].visible ? under(all[i], wanted) : null
                if (found) return found
            }
            return null
        }
        function waitFor(method) { tryVerify(() => chat.asked.some((one) => one.method === method)) }
        function saying(item, text) { return under(item, (one) => one.text === text) }

        function test_aStoppedTurnGoesOnOnceSignedIn() {
            row = createTemporaryObject(aRow, window, { stopped: true })
            verify(row.height > 0)
            waitFor("get_login_providers")
            verify(chat.answer("get_login_providers", { providers: [claude] }))
            verify(saying(row, "Claude is signed out"))
            verify(saying(row, "Retry"))
            mouseClick(saying(row, "Sign in"))
            verify(saying(row, "Signing in…"))
            waitFor("get_login_providers")
            verify(chat.answer("get_login_providers", { providers: [claude] }))
            verify(chat.asked.some((one) => one.method === "login" && one.params.providerId === "anthropic"))
            // The row goes while the sign-in runs (scrolled away): the turn goes on all the same.
            row.destroy()
            wait(0)
            verify(chat.answer("login", { cancelled: false }))
            compare(chat.said, ["Claude"])
            compare(chat.sent, ["/retry"])
        }
        function test_theRowCountsItsTries() {
            row = createTemporaryObject(aRow, window, { stopped: true, tries: 3 })
            verify(saying(row, "Sign in. Tried 3 times."))
            row.back = null
            verify(saying(row, "The chat stopped here 3 times: Claude is signed out."))
            row.tries = 1
            verify(saying(row, "The chat stopped here: Claude is signed out."))
        }
        function test_aCancelledSignInLeavesTheRow() {
            row = createTemporaryObject(aRow, window, { stopped: true })
            waitFor("get_login_providers")
            verify(chat.answer("get_login_providers", { providers: [claude] }))
            mouseClick(saying(row, "Sign in"))
            waitFor("get_login_providers")
            verify(chat.answer("get_login_providers", { providers: [claude] }))
            chat.answer("login", { cancelled: true })
            compare(chat.sent, [])
            verify(saying(row, "Sign in"))
        }
        function test_signedInFromElsewhereAStoppedTurnGoesOnByAButton() {
            row = createTemporaryObject(aRow, window, { stopped: true })
            waitFor("get_login_providers")
            verify(chat.answer("get_login_providers", { providers: [Object.assign({}, claude, { authenticated: true })] }))
            verify(saying(row, "This chat stopped while Claude was signed out"))
            verify(!saying(row, "Sign in"))
            let went = 0
            row.retry.connect(() => went += 1)
            // In its place once the row is laid out again.
            waitForItemPolished(saying(row, "Go on").parent)
            wait(50)
            mouseClick(saying(row, "Go on"))
            compare(went, 1)
        }
        function test_aNoticeSaysNothingUntilItIsKnownToHold() {
            row = createTemporaryObject(aRow, window, {})
            let left = 0
            row.dismiss.connect(() => left += 1)
            compare(row.height, 0)
            waitFor("get_login_providers")
            verify(chat.answer("get_login_providers", { providers: [claude] }))
            verify(row.height > 0)
            compare(left, 0)
            again.know(window.gone, false)
            compare(row.height, 0)
            compare(left, 1)
        }
        function test_anOlderOneIsADimLine() {
            row = createTemporaryObject(aRow, window, { back: null, stopped: true })
            verify(saying(row, "The chat stopped here: Claude is signed out."))
            verify(!saying(row, "Sign in"))
            compare(chat.asked.length, 0)
        }

        readonly property string onServer: "https://claude.ai/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A54545%2Fcallback"
        function test_aPageThatEndsOnTheServerOpensThereFirst() {
            const page = createTemporaryObject(aPage, window, { link: { url: onServer, name: "Anthropic (Claude Pro/Max)" }, cancels: true })
            verify(saying(page, "Sign in here"))
            verify(saying(page, "Cancel"))
            verify(!saying(page, "the box"))
            verify(chat.answer("A0.browser.status", { app: { available: true } }))
            verify(saying(page, "Sign in here"))
            mouseClick(saying(page, "Use this device's browser instead"))
            verify(saying(page, "Open the sign-in page"))
            verify(saying(page, "Paste the address below."))
            verify(saying(page, "the box"))
            verify(!saying(page, "Cancel"))
        }
        function test_withoutABrowserThereItOpensHere() {
            const page = createTemporaryObject(aPage, window, { link: { url: onServer, name: "Claude" } })
            chat.answer("A0.browser.status", { app: { available: false } })
            verify(!saying(page, "Sign in here"))
            verify(saying(page, "Open the sign-in page"))
            verify(saying(page, "the box"))
        }
        function test_anyOtherPageOpensHere() {
            const page = createTemporaryObject(aPage, window, { link: { url: "https://github.com/login/device", name: "GitHub Copilot" }, instructions: "Enter code 12-34" })
            compare(chat.asked.length, 0)
            verify(saying(page, "Enter code 12-34"))
            verify(saying(page, "Copy link"))
            verify(!saying(page, "Paste the address below."))
            page.link = { url: "javascript:alert(1)", name: "Bad" }
            verify(!saying(page, "Open the sign-in page"))
        }
    }
}
