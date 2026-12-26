// Pairing a device in the web app's words (apps/ui/src/pairing/: deviceKinds.ts, panelWords.ts, RequestPrompt.tsx,
// ShowCode.tsx), held to them by tools/pairing.test.ts.

/** The requests a notification was raised for, by id: one module for the app, so a second window tells none again. */
const told = new Set()

/** Whether request `id` is new to the app (and from now on known). */
export function firstTell(id) {
    if (told.has(id)) return false
    told.add(id)
    return true
}

/** A device kind in words, beside a device's name. */
export const KIND_WORDS = {
    "home-screen-app": "Home Screen app",
    "desktop-window": "desktop window",
    browser: "browser",
    "browser-relay": "browser relay",
    "iphone-app": "iPhone app",
}

/** The app an origin names, in words the person knows it by. */
function appOf(origin) {
    const at = origin.indexOf("://")
    const scheme = origin.slice(0, at)
    const rest = origin.slice(at + 3)
    const start = rest.length > 8 ? rest.slice(0, 8) + "…" : rest
    switch (scheme) {
    case "moz-extension":
        return "a Firefox or Zen extension (moz-extension://" + start + ")"
    case "chrome-extension":
        return "a Chrome or Edge extension (chrome-extension://" + start + ")"
    case "vscode-webview":
    case "vscode-file":
        return "VS Code"
    default:
        return rest
    }
}

/** Which app the panel is inside; null when it is no panel. */
export function panelInside(from) {
    if (from.framedBy !== undefined) return appOf(from.framedBy)
    return from.framed === true ? "another app that did not say which" : null
}

/** What the person allowing a request is told when it comes from a panel; null when it is from a page of its own. */
export function panelWarning(request) {
    const inside = panelInside(request)
    if (inside === null) return null
    const held = "In a panel inside " + inside + ". It will hold this device's key."
    if (request.framedBy === undefined || request.framedBefore === undefined) return held
    return request.framedBefore === null
        ? held + " This app has not paired before."
        : held + " The same app paired before as " + request.framedBefore + "."
}

/** The desktop notification's body for a request (its title is "A device wants to pair"). */
export function notifyBody(request) {
    const notice = panelWarning(request)
    return request.name + " shows " + request.code + (notice === null ? "" : ". " + notice)
}

/** The 6 digits as the prompt shows them, in two groups of 3. */
export function digits(code) {
    return code.slice(0, 3) + " " + code.slice(3)
}

/** A device's own words in a styled text: shown as they are, tags and all. */
const plain = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")

/** Who asks, as a styled text: its name and its kind. */
export function whoAsks(request) {
    return "<b>" + plain(request.name) + "</b> (" + (KIND_WORDS[request.kind] || request.kind) + ")"
}

/** The device that scanned a shown code (`asks`), as a styled text. */
export function scannedWords(code) {
    const on = code.machine === null || code.name.includes(code.machine) ? "" : " on " + plain(code.machine)
    return whoAsks(code) + on + " scanned the code and asks to pair. Once paired, it can use the app as you: your chats, files and settings."
}

/** What stands in a shown code's place, and the words of its button ("" for none); null while the code or a device that asks does. */
export function codeSays(code) {
    switch (code.state) {
    case "making":
        return { words: "Making a code…", next: "" }
    case "failed":
        return { words: code.message, next: "New code" }
    case "allowed":
        return { words: code.name + " is paired.", next: "Pair another device" }
    case "denied":
        return { words: code.name + " was turned down.", next: "New code" }
    case "twice":
        return {
            words: "Two devices scanned this code, so neither was let in. If only one of them was yours, somebody else saw the code.",
            next: "New code",
        }
    case "over":
        return { words: "The code has run out.", next: "New code" }
    default:
        return null
    }
}
