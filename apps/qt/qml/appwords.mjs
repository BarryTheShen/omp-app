// Settings → App's words for search by meaning and the devices, as the web app's `SearchSection.tsx`, `Devices.tsx`
// and their helpers, held to the web's words by `tools/appwords.test.ts`. ES2016, as QML runs it.
import { clockText, dayText } from "./threads.mjs";

/** How far the index of every chat's talk is (`A0.chatSearch` state's `status`). */
export function indexWords(status) {
  if (status.problem !== null) return "Indexing stopped: " + status.problem;
  if (status.chats === 0)
    return status.indexing ? "Looking for chats to index…" : "No chat indexed yet.";
  const count =
    status.indexed +
    " of " +
    status.chats +
    " " +
    (status.chats === 1 ? "chat" : "chats") +
    " indexed";
  return status.indexing ? count + "; indexing now." : count + ".";
}

/** What a test of the embedding service came to. */
export function testWords(test) {
  return test.ok
    ? "It answered in " + test.ms + " ms with vectors of " + test.dimensions + " numbers."
    : "It did not answer: " + test.message;
}

/** Whether the index is behind or at work, so the section reads it again. */
export function indexFollowing(state) {
  return (
    state !== null &&
    state.settings.enabled === true &&
    (state.status.indexing || state.status.indexed < state.status.chats)
  );
}

/** A paired device's kind in words (the web's `DEVICE_KIND_WORDS`). */
export const DEVICE_KIND_WORDS = {
  "home-screen-app": "Home Screen app",
  "desktop-window": "desktop window",
  browser: "browser",
  "browser-relay": "browser relay",
  "iphone-app": "iPhone app",
};

/** The app an origin names, in words the person knows it by (the web's `framed-by.ts`). */
function appOf(origin) {
  const at = origin.indexOf("://");
  const scheme = origin.slice(0, at);
  const rest = origin.slice(at + 3);
  const start = rest.length > 8 ? rest.slice(0, 8) + "…" : rest;
  if (scheme === "moz-extension")
    return "a Firefox or Zen extension (moz-extension://" + start + ")";
  if (scheme === "chrome-extension")
    return "a Chrome or Edge extension (chrome-extension://" + start + ")";
  if (scheme === "vscode-webview" || scheme === "vscode-file") return "VS Code";
  return rest;
}

/** Which app a panel is inside; null when the device or request is no panel. */
export function panelInside(from) {
  if (from.framedBy !== undefined && from.framedBy !== null) return appOf(from.framedBy);
  return from.framed === true ? "another app that did not say which" : null;
}

/** What the person allowing a request from a panel is told: the app, that it will hold the key, and whether it paired before. */
export function panelWarning(request) {
  const inside = panelInside(request);
  if (inside === null) return null;
  const held = "In a panel inside " + inside + ". It will hold this device's key.";
  if (request.framedBy === undefined || request.framedBefore === undefined) return held;
  return request.framedBefore === null
    ? held + " This app has not paired before."
    : held + " The same app paired before as " + request.framedBefore + ".";
}

/** How long ago, as the web's `relTime`: "now", "42s ago", "5m ago", "3h ago", "2d ago". */
export function relTime(tsMs, nowMs) {
  if (!Number.isFinite(tsMs)) return "";
  const delta = nowMs - tsMs;
  if (delta < 10000) return "now";
  const s = Math.floor(delta / 1000);
  if (s < 60) return s + "s ago";
  const min = Math.floor(s / 60);
  if (min < 60) return min + "m ago";
  const h = Math.floor(min / 60);
  if (h < 24) return h + "h ago";
  return Math.floor(h / 24) + "d ago";
}

/** A one-time code as shown: `ABCD-1234`. */
export function formatPairingCode(code) {
  return code.slice(0, 4) + "-" + code.slice(4);
}

/** The link a QR code opens: the app at its address, pairing with the code. */
export function pairingLink(address, code) {
  return address.replace(/\/+$/, "") + "/#pair=" + code;
}

/** When a device was last seen, in words. */
export function seenWords(device, nowMs) {
  return device.lastSeenAt === null || device.lastSeenAt === undefined
    ? "Not connected yet"
    : "Last seen " + relTime(Date.parse(device.lastSeenAt), nowMs);
}

/** When an update of the phone's app was published, as "Dec 24, 12:30 PM". */
const published = (at) => dayText(at) + ", " + clockText(at);

/** What brings the newer one, as its person does it (the web's `pairing/runs.ts`). */
const BRINGS = {
  reload: "reload it",
  reopen: "close and open the app",
  update: "press Update in it",
  install: "install the app again",
};

/** What a paired device runs: "omp-app 0.3.2503, the newest", or what it runs, what is out, and what brings it. */
export function runsWords(device) {
  const runs = device.runs;
  const newer = device.newer;
  const has =
    runs === null
      ? "An older omp-app"
      : typeof runs === "number"
        ? "Update of " + published(runs)
        : "omp-app " + (runs === "0.0.0" ? "dev" : runs);
  if (newer === null) return has + ", the newest";
  const out =
    typeof newer.edition === "number" ? "the one of " + published(newer.edition) : newer.edition;
  return has + "; " + out + " is out: " + BRINGS[newer.by];
}

/** What Settings says of Bark (the web's `push/barkWords.ts`). */
export const BARK_INTRO =
  "For an iPhone app that cannot get notifications of its own (the omp RN app, signed with a free Apple ID): every notification the app sends also goes to Bark, an iPhone app that takes pushes from a server. Tapping one opens the chat in the omp RN app. Bark's server and device key are in the Bark app.";

/** The Bark server set, in words. */
export function barkSetWords(settings) {
  return (
    "Notifications also go to " +
    settings.server +
    (settings.encrypted ? ", encrypted end to end" : "") +
    "."
  );
}

/** What a test sent to every device and Bark came to. */
export function barkTestWords(result) {
  return result.failed === 0
    ? "Sent to " +
        (result.sent === 1 ? "1 place" : result.sent + " places") +
        ": it shows in a moment."
    : "Sent to " +
        result.sent +
        "; " +
        result.failed +
        " did not take it. Check Bark's server and device key.";
}

/** Why a Bark server, device key and encryption key cannot be saved (the contract's `BarkSetArgs`), or null. */
export function barkProblem(server, deviceKey, encryptionKey) {
  if (server.length > 400 || !/^https?:\/\/[^\s/]+(\/\S*)?$/.test(server))
    return "A Bark server is an http or https address.";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceKey))
    return "A Bark device key is 8 to 64 letters, digits, '-' or '_'.";
  if (
    encryptionKey !== "" &&
    !/^[\x21-\x7e]{16}$|^[\x21-\x7e]{24}$|^[\x21-\x7e]{32}$/.test(encryptionKey)
  )
    return "A Bark encryption key is 16, 24 or 32 characters, as set in the Bark app.";
  return null;
}
