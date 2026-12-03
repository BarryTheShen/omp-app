// A request to pair in the web app's words (apps/ui/src/pairing/: deviceKinds.ts, panelWords.ts, RequestPrompt.tsx),
// held to them by tools/pairing.test.ts.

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
