// Every key of the app, as the web app's table has them (`apps/ui/src/keys/table.ts`): the same ids, groups, scopes,
// keys and labels, held to the web's by `tools/keys.test.ts`. `AVAILABLE` names the ones whose target this app has; the
// others come with their parity items (`KEYS-PLAN.md`) and are neither bound nor listed. ES2016, as every qml/*.mjs.

export const BINDINGS = [
    { id: "splitRight", group: "Windows", scope: "workspace", hotkey: "ctrl+shift+o", label: "Split right into a blank window" },
    { id: "splitDown", group: "Windows", scope: "workspace", hotkey: "ctrl+shift+e", label: "Split down into a blank window" },
    { id: "zoom", group: "Windows", scope: "workspace", hotkey: "ctrl+shift+enter", label: "Zoom the window, or back" },
    { id: "focusPane", group: "Windows", scope: "workspace", hotkey: "meta+ctrl+left, meta+ctrl+right, meta+ctrl+up, meta+ctrl+down", label: "Go to the window in that direction" },
    { id: "cyclePane", group: "Windows", scope: "workspace", hotkey: "meta+ctrl+bracketleft, meta+ctrl+bracketright", label: "Go to the previous or next window" },
    { id: "resizePane", group: "Windows", scope: "workspace", hotkey: "meta+ctrl+shift+left, meta+ctrl+shift+right, meta+ctrl+shift+up, meta+ctrl+shift+down", label: "Make the window narrower, wider, taller or shorter" },
    { id: "equalize", group: "Windows", scope: "workspace", hotkey: "meta+ctrl+equal", label: "Share the space equally" },
    { id: "paneMode", group: "Windows", scope: "workspace", hotkey: "ctrl+shift+space", label: "Window mode, without Super: arrows go, Shift+arrows resize, = shares, [ ] cycle, Esc ends" },
    { id: "swapPane", group: "Windows", scope: "workspace", hotkey: "ctrl+shift+f8", label: "Swap with the next window" },
    { id: "closePane", group: "Windows", scope: "workspace", hotkey: "ctrl+shift+w", label: "Close the window" },
    { id: "newTab", group: "Workspaces", scope: "workspace", hotkey: "ctrl+t", label: "New workspace" },
    { id: "newChat", group: "Workspaces", scope: "workspace", hotkey: "ctrl+o", label: "New chat" },
    { id: "closeTab", group: "Workspaces", scope: "workspace", hotkey: "ctrl+w, ctrl+shift+q", label: "Close the workspace" },
    { id: "reopenTab", group: "Workspaces", scope: "workspace", hotkey: "ctrl+shift+t", label: "Reopen the workspace closed last" },
    { id: "nextTab", group: "Workspaces", scope: "workspace", hotkey: "ctrl+tab, ctrl+pagedown, ctrl+shift+right", label: "Next workspace" },
    { id: "previousTab", group: "Workspaces", scope: "workspace", hotkey: "ctrl+shift+tab, ctrl+pageup, ctrl+shift+left", label: "Previous workspace" },
    { id: "goToTab", group: "Workspaces", scope: "workspace", hotkey: "ctrl+1, ctrl+2, ctrl+3, ctrl+4, ctrl+5, ctrl+6, ctrl+7, ctrl+8, ctrl+9", label: "Go to workspace 1 to 8; 9: the last one", appWindowOnly: true },
    { id: "renameTab", group: "Workspaces", scope: "workspace", hotkey: "ctrl+shift+alt+t", label: "Rename the workspace" },
    { id: "moveTabRight", group: "Workspaces", scope: "workspace", hotkey: "ctrl+shift+period", label: "Move the workspace right" },
    { id: "moveTabLeft", group: "Workspaces", scope: "workspace", hotkey: "ctrl+shift+comma", label: "Move the workspace left" },
    { id: "palette", group: "App", scope: "workspace", hotkey: "ctrl+k, meta+k", label: "Open the palette" },
    { id: "shortcuts", group: "App", scope: "workspace", hotkey: "ctrl+slash, meta+slash", label: "Show the keys" },
    { id: "settings", group: "App", scope: "workspace", hotkey: "ctrl+comma, meta+comma", label: "Open the settings" },
    { id: "dashboard", group: "App", scope: "workspace", hotkey: "ctrl+shift+d, meta+shift+d", label: "Open the dashboard" },
    { id: "sidePanel", group: "App", scope: "workspace", hotkey: "ctrl+alt+b", label: "Show or hide the side panel" },
    { id: "chatList", group: "App", scope: "workspace", hotkey: "ctrl+b", label: "Show or hide the chat list" },
    { id: "newWindow", group: "App", scope: "workspace", hotkey: "ctrl+shift+n", label: "New app window", desktopOnly: true },
    { id: "servers", group: "App", scope: "workspace", hotkey: "ctrl+shift+s", label: "Switch server", desktopOnly: true },
    { id: "zoomIn", group: "App", scope: "workspace", hotkey: "ctrl+equal, ctrl+shift+equal, ctrl+add", label: "Zoom the app in", desktopOnly: true },
    { id: "zoomOut", group: "App", scope: "workspace", hotkey: "ctrl+minus, ctrl+subtract", label: "Zoom the app out", desktopOnly: true },
    { id: "zoomReset", group: "App", scope: "workspace", hotkey: "ctrl+0", label: "The app at 100%", desktopOnly: true },
    { id: "foldTools", group: "Transcript", scope: "pane", hotkey: "alt+o", label: "Open or fold every tool card" },
    { id: "foldThinking", group: "Transcript", scope: "pane", hotkey: "alt+t", label: "Show or hide thinking" },
    { id: "agentHub", group: "Transcript", scope: "pane", hotkey: "alt+a", label: "Open or close the Agent Hub" },
    { id: "planMode", group: "Message box", scope: "pane", hotkey: "alt+shift+p", label: "Plan mode on or off" },
    { id: "send", group: "Message box", scope: "box", hotkey: "enter", label: "Send (while omp works: steer)" },
    { id: "newline", group: "Message box", scope: "box", hotkey: "shift+enter, alt+enter", label: "New line" },
    { id: "followUp", group: "Message box", scope: "box", hotkey: "ctrl+enter", label: "Queue a follow-up; approve when an approval waits" },
    { id: "deny", group: "Message box", scope: "box", hotkey: "escape", label: "Deny when an approval waits" },
    { id: "history", group: "Message box", scope: "box", hotkey: "up, down", label: "Go through what was sent" },
    { id: "thinkingLevel", group: "Message box", scope: "box", hotkey: "shift+tab", label: "Next thinking level" },
    { id: "model", group: "Message box", scope: "box", hotkey: "alt+p", label: "Choose the model" },
    { id: "voice", group: "Message box", scope: "box", hotkey: "alt+v", label: "Voice input: start recording (Enter is Done, Esc cancels)" },
    { id: "starModel", group: "Message box", scope: "menu", hotkey: "alt+s", label: "In the model menu: star or unstar the highlighted model" },
    { id: "hideModel", group: "Message box", scope: "menu", hotkey: "alt+h", label: "In the model menu: hide or show the highlighted model" },
    { id: "askHide", group: "Message box", scope: "pane", hotkey: "alt+h", label: "Hide or show the questions omp asks" },
    { id: "nextRole", group: "Message box", scope: "pane", hotkey: "ctrl+p", label: "Next role's model (smol, default, slow)" },
    { id: "previousRole", group: "Message box", scope: "pane", hotkey: "ctrl+shift+p", label: "Previous role's model" },
    { id: "modelHub", group: "Message box", scope: "pane", hotkey: "alt+m", label: "Models: give each role its model" },
    { id: "retry", group: "Message box", scope: "box", hotkey: "alt+r", label: "Retry the failed turn" },
    { id: "takeBack", group: "Message box", scope: "box", hotkey: "alt+up", label: "Take the last queued message back" },
    { id: "workbench", group: "Workbench", scope: "workspace", hotkey: "alt+w", label: "Open Workbench" },
    { id: "workbenchNew", group: "Workbench", scope: "workbench", hotkey: "alt+n", label: "New thread" },
    { id: "workbenchSearch", group: "Workbench", scope: "workbench", hotkey: "slash", label: "Search the threads" },
    { id: "workbenchMove", group: "Workbench", scope: "workbench", hotkey: "down, up, j, k", label: "Move through the threads; Enter opens one" },
    { id: "workbenchBack", group: "Workbench", scope: "workbench", hotkey: "escape", label: "Back to the threads" },
    { id: "workbenchReply", group: "Workbench", scope: "workbench", hotkey: "r", label: "Reply in the thread" },
    { id: "workbenchClose", group: "Workbench", scope: "workbench", hotkey: "alt+c", label: "Close or reopen the thread" },
];

/** The bindings whose target this app has: bound by the window and listed by the keys sheet and the palette. */
const AVAILABLE = [
    "newChat", "chatList", "sidePanel", "newWindow", "palette", "shortcuts", "settings", "dashboard", "zoomIn", "zoomOut", "zoomReset",
    "splitRight", "splitDown", "focusPane", "cyclePane", "resizePane", "equalize", "swapPane", "closePane",
    "newTab", "closeTab", "reopenTab", "nextTab", "previousTab", "goToTab", "renameTab", "moveTabRight", "moveTabLeft",
    "workbench", "workbenchNew", "workbenchSearch", "workbenchMove", "workbenchBack", "workbenchReply", "workbenchClose",
    "foldTools", "foldThinking", "agentHub", "planMode",
    "send", "newline", "followUp", "deny", "history", "thinkingLevel", "model", "voice", "retry", "takeBack",
    "starModel", "hideModel", "askHide", "nextRole", "previousRole", "modelHub", "servers", "zoom", "paneMode",
];

export function available(id) {
    return AVAILABLE.indexOf(id) >= 0;
}

export function binding(id) {
    for (let i = 0; i < BINDINGS.length; i++) if (BINDINGS[i].id === id) return BINDINGS[i];
    return null;
}

/** The keys sheet's groups, in the web sheet's order (`palette/Shortcuts.tsx`). */
const SHEET_GROUPS = ["Windows", "Workspaces", "Message box", "Transcript", "Workbench", "App"];

/**
 * What the keys sheet (Ctrl+/) lists: each group with its bindings this app has, each with its label and a keycap per
 * alternative, as the web's sheet; a group with none is left out.
 */
export function sheet() {
    return SHEET_GROUPS.map((group) => ({
        group: group,
        rows: BINDINGS.filter((each) => each.group === group && available(each.id))
            .map((each) => ({ id: each.id, label: each.label, caps: chords(each.hotkey).map(keycap) })),
    })).filter((each) => each.rows.length > 0);
}

const MODIFIERS = ["meta", "ctrl", "alt", "shift"];
const ALIASES = { up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright", esc: "escape", return: "enter", control: "ctrl" };

/** One alternative of a hotkey with its modifiers in a fixed order (the web's `normalize`). */
export function normalize(chord) {
    const parts = chord.trim().toLowerCase().split("+").map((part) => ALIASES[part] || part);
    const modifiers = MODIFIERS.filter((modifier) => parts.indexOf(modifier) >= 0);
    const keys = parts.filter((part) => MODIFIERS.indexOf(part) < 0);
    return modifiers.concat(keys).join("+");
}

/** A binding's alternatives, each normalized (the web's `chords`). */
export function chords(hotkey) {
    return hotkey.split(",").map(normalize);
}

const QT_MODIFIER = { meta: "Meta", ctrl: "Ctrl", alt: "Alt", shift: "Shift" };
const QT_KEY = {
    enter: "Return", escape: "Esc", tab: "Tab", space: "Space",
    arrowup: "Up", arrowdown: "Down", arrowleft: "Left", arrowright: "Right",
    pagedown: "PgDown", pageup: "PgUp",
    bracketleft: "[", bracketright: "]", period: ".", comma: ",", slash: "/", equal: "=", minus: "-",
    add: "Num++", subtract: "Num+-",
};

/**
 * One chord as Qt's key sequence writes it: `ctrl+shift+o` → `Ctrl+Shift+O`. Shift with `=` is the `+` key itself, as Qt
 * reads it (`ctrl+shift+equal` → `Ctrl++`); the keypad's add and subtract are Qt's `Num+` keys.
 */
export function qtSequence(chord) {
    const parts = normalize(chord).split("+");
    const key = parts[parts.length - 1];
    let modifiers = parts.slice(0, -1);
    let name = QT_KEY[key];
    if (key === "equal" && modifiers.indexOf("shift") >= 0) {
        modifiers = modifiers.filter((modifier) => modifier !== "shift");
        name = "+";
    }
    if (name === undefined) name = key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
    return modifiers.map((modifier) => QT_MODIFIER[modifier]).concat([name]).join("+");
}

/** Every alternative of a binding as Qt key sequences, for a `Shortcut`'s `sequences`. */
export function qtSequences(hotkey) {
    return chords(hotkey).map(qtSequence);
}

const SHOWN = {
    meta: "Super", ctrl: "Ctrl", alt: "Alt", shift: "Shift", enter: "Enter", escape: "Esc", tab: "Tab",
    arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", bracketleft: "[", bracketright: "]",
    period: ".", comma: ",", slash: "/", equal: "=", minus: "-", space: "Space", pagedown: "PgDn", pageup: "PgUp",
};

/** How a binding reads on a keycap, as the web's in its desktop window: its first alternative, `Ctrl+Shift+O`. */
export function keycap(hotkey) {
    const first = chords(hotkey)[0] || "";
    return first.split("+").map((part) => SHOWN[part] || part.toUpperCase()).join("+");
}
