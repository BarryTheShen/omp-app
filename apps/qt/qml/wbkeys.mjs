// Workbench's keys, while the keys are in it, as the web app's (`apps/ui/src/panels/workbench/keys.ts`, held to it by
// `tools/wbkeys.test.ts`): / searches, Alt+N opens a new thread, Up and Down (or J and K) move through the threads and
// Enter opens one; in a thread R goes to the reply box and Alt+C closes or reopens it. The letters act only outside a
// text field, so typing is never taken. ES2016, as every qml/*.mjs.

const KEY_UP = 0x01000013;
const KEY_DOWN = 0x01000015;
const SHIFT = 0x02000000;
const CONTROL = 0x04000000;
const ALT = 0x08000000;
const META = 0x10000000;

/**
 * A Qt key press (`event.key`, `event.text`, `event.modifiers`) as the web's `KeyPress`: `typing` when the keys are in
 * a text field, `inSearch` when that field is the list's search.
 */
export function pressOf(key, text, modifiers, typing, inSearch) {
    const letter = key >= 0x41 && key <= 0x5a ? String.fromCharCode(key) : "";
    return {
        key: key === KEY_DOWN ? "ArrowDown" : key === KEY_UP ? "ArrowUp" : text,
        code: letter !== "" ? "Key" + letter : "",
        altKey: (modifiers & ALT) !== 0,
        ctrlKey: (modifiers & CONTROL) !== 0,
        metaKey: (modifiers & META) !== 0,
        shiftKey: (modifiers & SHIFT) !== 0,
        typing: typing,
        inSearch: inSearch,
    };
}

/** Alt with this letter's key and nothing else. */
function altLetter(press, letter) {
    return press.altKey && !press.ctrlKey && !press.metaKey && !press.shiftKey
        && press.code === "Key" + letter.toUpperCase();
}

function plain(press) {
    return !press.altKey && !press.ctrlKey && !press.metaKey;
}

/** What a key does in Workbench's list ("search", "new", "next", "previous"), or null. */
export function listAction(press) {
    if (altLetter(press, "n")) return "new";
    if (!plain(press) || press.shiftKey) return null;
    if (press.typing && !press.inSearch) return null;
    if (press.key === "ArrowDown") return "next";
    if (press.key === "ArrowUp") return "previous";
    if (press.typing) return null;
    if (press.key === "/") return "search";
    if (press.key === "j") return "next";
    if (press.key === "k") return "previous";
    return null;
}

/** What a key does in an open thread ("reply", "toggle"), or null. */
export function threadAction(press) {
    if (altLetter(press, "c")) return "toggle";
    if (plain(press) && !press.shiftKey && !press.typing && press.key === "r") return "reply";
    return null;
}
