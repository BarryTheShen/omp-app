// omp's settings on the Settings page, as the web page reads them (`apps/ui/src/settings/model.ts`): the value in
// force, what is changed in the scope's own file, which settings omp shows now, their sections, their choices, and
// what a search finds. `tools/settings.test.ts` holds each to the web's. Entries are the config store's, by key.

import { OMP } from "./omp.mjs";
import { rowsOf, tableOf } from "./tables.mjs";

/** A setting's value in force: what a settings file, a variable or omp's default gives it. A secret's is never sent. */
export function inForce(def, entries) {
    const entry = entries[def.key];
    if (entry === undefined) return def.default;
    if (entry.secret) return undefined;
    return entry.value === undefined || entry.value === null ? def.default : entry.value;
}

/** Set in the scope's own settings file (every folder's, or this folder's): the row's changed dot and its Reset. */
export function changedHere(entry, layer) {
    if (entry === undefined || entry.source !== layer) return false;
    return entry.secret ? entry.isSet : entry.value !== null;
}

const notProject = (key) => (read, entries) => entries[key] === undefined || entries[key].source !== "project";

/** omp's named conditions for showing a setting (omp's `config/settings-ui.ts`), over the values in force. */
const CONDITIONS = {
    advisorEnabled: (read) => read("advisor.enabled") === true,
    vimModeEnabled: (read) => read("tui.vimMode") === true,
    hindsightActive: (read) => read("memory.backend") === "hindsight",
    mnemopiActive: (read) => read("memory.backend") === "mnemopi",
    autolearnActive: (read) => read("autolearn.enabled") === true,
    autoThinkingActive: (read) => read("defaultThinkingLevel") === "auto",
    usageAwareFallbackEnabled: (read) => read("retry.usageAwareFallback") === true,
    planModeEnabled: (read) => read("plan.enabled") === true,
    planAutosaveEnabled: (read) => read("plan.enabled") === true && read("plan.autosave") === true,
    composerPredictionsEnabled: (read) => read("composer.predictions") === true,
    usageLinesShown: (read) => read("display.usage.enabled") === true,
    requestUsageShown: (read) => {
        const items = read("display.usage.items");
        return read("display.usage.enabled") === true && Array.isArray(items)
            && items.some((item) => typeof item === "string" && item.startsWith("request."));
    },
    // omp edits these lists in the global file only: a folder's own list is not offered there.
    contextFilesExtraNotProject: notProject("contextFiles.extra"),
    restrictedFoldersNotProject: notProject("tools.restrictedFolders"),
    perCallModelAllowNotProject: notProject("task.perCallModelAllow"),
    unpausedProvidersNotProject: notProject("auth.unpausedProviders"),
};

/** Whether omp would show the setting now; a condition this copy does not know shows it. */
export function shown(def, read, entries) {
    if (def.condition === undefined) return true;
    const test = CONDITIONS[def.condition];
    return test === undefined || test(read, entries);
}

/** The settings omp shows now, over the entries in force. */
export function visible(settings, entries) {
    const byKey = {};
    for (const def of settings) byKey[def.key] = def;
    const read = (key) => {
        if (byKey[key] !== undefined) return inForce(byKey[key], entries);
        const entry = entries[key];
        return entry === undefined || entry.secret ? undefined : entry.value;
    };
    return settings.filter((def) => shown(def, read, entries));
}

/** How many of a tab's settings are changed in the scope's own file: the count by its name in the tab list. */
export function changedIn(defs, tabId, entries, layer) {
    return defs.filter((def) => def.tab === tabId && changedHere(entries[def.key], layer)).length;
}

/** A value in words, as "Changed from default: …" says it. */
export function valueText(def, value) {
    if (value === undefined || value === null || value === "") return "not set";
    if (typeof value === "boolean") return value ? "on" : "off";
    if (Array.isArray(value)) return value.length === 0 ? "none" : value.map(String).join(", ");
    if (typeof value === "object") return JSON.stringify(value);
    const now = choiceNow(def, value);
    const choice = choicesOf(def).find((one) => one.value === now);
    return choice === undefined ? String(value) : choice.label;
}

/** Whether a setting answers a search (already trimmed and lower-cased): its label, its description or its key. */
export function matches(def, query) {
    return (def.label + "\n" + def.description + "\n" + def.key).toLowerCase().includes(query);
}

/** A tab's settings in its sections: the unsectioned first, then omp's order, then any section omp does not list. */
export function sections(tab, defs) {
    const order = [null].concat(tab.groups);
    for (const def of defs) if (!order.includes(def.group)) order.push(def.group);
    return order
        .map((group) => ({ group: group, defs: defs.filter((def) => def.group === group) }))
        .filter((section) => section.defs.length > 0);
}

/** A value omp gives no label, as words: `one-at-a-time` reads "One at a time". */
function inWords(value) {
    const words = value.replace(/[-_]/g, " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a setting picks from: omp's list for it, an enum's values, or the only entries a list takes. */
export function choicesOf(def) {
    if (def.choices !== undefined) return def.choices;
    return (def.values || def.items || []).map((value) => ({ value: value, label: inWords(value) }));
}

/** What omp's choice "Default" of a number stands for (`compaction.thresholdPercent`). */
const OMPS_OWN = -1;

/** The choice a value is, as its list has it: a number's choices carry it as text, and omp's own -1 is "default". */
export function choiceNow(def, value) {
    if (value === undefined || value === null) return "";
    if (def.type === "number" && Number(value) === OMPS_OWN && (def.choices || []).some((choice) => choice.value === "default"))
        return "default";
    return String(value);
}

/** The value a choice is saved as. */
export function choiceValue(def, chosen) {
    if (def.type !== "number") return chosen;
    return chosen === "default" ? OMPS_OWN : Number(chosen);
}

/** One of omp's settings that is `on` or `off` in words: a switch, as one that is true or false. */
export function onOff(def) {
    const values = def.values || [];
    return values.length === 2 && values.includes("on") && values.includes("off");
}

/** A page's settings, those only omp's terminal reads apart: they change nothing in this app. */
export function forTerminal(defs) {
    return { here: defs.filter((def) => def.terminalOnly !== true), terminal: defs.filter((def) => def.terminalOnly === true) };
}

/** The fold over those: its title and what it says of them. */
export const TERMINAL_FOLD = {
    title: "Only in " + OMP + "'s terminal",
    words: "How " + OMP + " looks and works when you run it in a terminal. Chats in this app do not use these.",
};

/** omp's description in parts: what it puts between backticks is code, and is shown as such without them. */
export function codeParts(text) {
    const parts = [], codes = /(^|[^`])`([^`]+)`(?!`)/g;
    let at = 0;
    for (let match = codes.exec(text); match !== null; match = codes.exec(text)) {
        const from = match.index + match[1].length;
        if (from > at) parts.push({ text: text.slice(at, from), code: false });
        parts.push({ text: match[2], code: true });
        at = match.index + match[0].length;
    }
    if (at < text.length) parts.push({ text: text.slice(at), code: false });
    return parts;
}

/** Those parts as rich text, the code in `face` and `ink` on `fill`. */
export function partsHtml(parts, face, ink, fill) {
    return parts.map((part) => part.code
        ? '<span style="font-family:\'' + face + "'; color:" + ink + "; background-color:" + fill + ';">&nbsp;' + escapeHtml(part.text) + "&nbsp;</span>"
        : escapeHtml(part.text)).join("");
}

/** A choice shown as a segmented switch (a few short choices) rather than a menu. */
export function segmented(choices) {
    return choices.length <= 3 && choices.every((choice) => choice.label.length <= 14);
}

/**
 * A control with no room beside its label in a narrow page: a text, a secret, or choices side by side that are long
 * together. There it stands under the words.
 */
export function roomy(def) {
    const control = controlOf(def);
    if (control === "secret" || control === "text") return true;
    if (control !== "choice") return false;
    const choices = choicesOf(def);
    return segmented(choices) && choices.reduce((sum, choice) => sum + choice.label.length, 0) > 16;
}

/**
 * The control a setting gets, as the web page's `SettingControl`: "secret", "switch", "choice", "number", "text",
 * "members" (a list of known entries), "lines" (a list, one per line), "table" (`tables.mjs`) or "json". `value`: the one in force.
 */
export function controlOf(def, value) {
    if (def.secret) return "secret";
    const table = tableOf(def.key);
    if (table !== undefined && rowsOf(table, value) !== null) return "table";
    switch (def.type) {
        case "boolean":
            return "switch";
        case "enum":
            return onOff(def) ? "switch" : "choice";
        case "number":
        case "string":
            return choicesOf(def).length > 0 ? "choice" : def.type === "number" ? "number" : "text";
        case "array":
            if (choicesOf(def).length > 0) return "members";
            return allText(value) ? "lines" : "json";
        default:
            return "json";
    }
}

/** A list's members as its control shows them: where the order matters, the chosen ones first, then the others. */
export function memberRows(def, value) {
    const choices = choicesOf(def);
    const members = Array.isArray(value) ? value.map(String) : [];
    if (def.ordered !== true) return choices.map((choice) => ({ value: choice.value, label: choice.label, on: members.includes(choice.value) }));
    const chosen = members.map((member) => {
        const choice = choices.find((one) => one.value === member);
        return { value: member, label: choice === undefined ? member : choice.label, on: true };
    });
    const rest = choices.filter((choice) => !members.includes(choice.value)).map((choice) => ({ value: choice.value, label: choice.label, on: false }));
    return chosen.concat(rest);
}

/** A list with `member` turned on (added at its end) or off. */
export function toggled(value, member, on) {
    const members = Array.isArray(value) ? value.map(String) : [];
    if (on) return members.includes(member) ? members : members.concat([member]);
    return members.filter((one) => one !== member);
}

/** A list with the member at `index` moved one place up (-1) or down (1). */
export function moved(value, index, by) {
    const next = Array.isArray(value) ? value.map(String) : [];
    const item = next.splice(index, 1);
    if (item.length > 0) next.splice(index + by, 0, item[0]);
    return next;
}

/** A list typed one per line: its lines trimmed, blank ones left out. */
export function linesOf(draft) {
    return draft.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/** A list in force as its one-per-line text. */
export function linesText(value) {
    return Array.isArray(value) ? value.map(String).join("\n") : "";
}

/** A list a line can stand for each entry of; one that holds anything but texts is JSON. */
function allText(value) {
    return !Array.isArray(value) || value.every((each) => typeof each === "string" || typeof each === "number");
}

/** A value edited as JSON, as its text. */
export function jsonText(value) {
    return value === undefined || value === null ? "" : JSON.stringify(value, null, 2);
}

/**
 * What a JSON field's text saves: `{unset: true}` when emptied, `{value}` when it is the right kind of JSON, `{wrong}`
 * with the words to show when it is not, `{same: true}` when nothing changed.
 */
export function jsonWrite(def, draft, current) {
    if (draft.trim() === current.trim()) return { same: true };
    if (draft.trim() === "") return { unset: true };
    let parsed;
    try {
        parsed = JSON.parse(draft);
    } catch (error) {
        return { wrong: "This is not valid JSON." };
    }
    const list = def.type === "array";
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) !== list)
        return { wrong: list ? 'Type a JSON list, like ["a", "b"].' : 'Type a JSON object, like {"name": 1}.' };
    return { value: parsed };
}

/** A value in force as its text field shows it. */
export function fieldText(value) {
    return value === undefined || value === null ? "" : String(value);
}

/**
 * What a text or number field saves on Enter or on leaving it: `{same}`, `{unset}` when emptied (omp's default
 * again), `{value}`, or `{wrong: "Type a number."}`.
 */
export function textWrite(draft, current, numeric) {
    if (draft === current) return { same: true };
    if (draft.trim() === "") return { unset: true };
    if (!numeric) return { value: draft };
    const number = Number(draft.trim());
    return isFinite(number) ? { value: number } : { wrong: "Type a number." };
}

/** The value a choice picks, or `{same}` when it is the one in force. */
export function choiceWrite(def, next, value) {
    return next === choiceNow(def, value) ? { same: true } : { value: choiceValue(def, next) };
}

/** What a switch is for a value, and the value it saves. */
export const switchedOn = (value) => value === true || value === "on";
export const switchValue = (def, on) => (onOff(def) ? (on ? "on" : "off") : on);

/** Where a provider's sign-in comes from when it is no stored account, and where to sign out of it (`SignIn.tsx`). */
export function sourceWords(source) {
    switch (source.kind) {
        case "env":
            return source.envVar === undefined
                ? "Signed in through an environment variable: unset it to sign out."
                : "Signed in through the environment variable " + source.envVar + ": unset it to sign out.";
        case "config":
            return "Signed in through a key in " + OMP + "'s models.yml: remove it there to sign out.";
        case "runtime":
            return "Signed in through the key " + OMP + " was started with (--api-key).";
        default:
            return "";
    }
}

/** omp's providers as the sign-in shows them: those signed in, with their accounts, and those one can sign in to. */
export function signInLists(providers) {
    return {
        signedIn: providers.filter((provider) => provider.authenticated),
        choices: providers.filter((provider) => provider.available),
    };
}

/** The lines under a signed-in provider: no stored account says where its key comes from, else they are listed. */
export function accountNotes(accounts) {
    const notes = [];
    if (accounts.accounts.length === 0) notes.push(accounts.otherSource === undefined ? "Signed in." : sourceWords(accounts.otherSource));
    else if (accounts.otherSource !== undefined) notes.push(sourceWords(accounts.otherSource));
    return notes;
}

/** The chat's question a sign-in waits on, when it asks one: it carries the sign-in's page. */
export function signInQuestion(requests) {
    return requests.find((request) => request.method === "ui.input" && request.params && request.params.signIn !== undefined);
}

/** omp's limits on a saved secret (`SecretName`, `SECRET_MIN_LENGTH`, `SECRET_MAX_LENGTH` in the contracts). */
export const SECRET_NAME_MAX = 64;
export const SECRET_MIN_LENGTH = 8;
export const SECRET_MAX_LENGTH = 16384;

/**
 * Why omp would refuse a secret with this name (trimmed) and value, in the contract's words, or "" when it takes it:
 * the dialog says so before it sends, as the web's does (`SecretAddArgs`).
 */
export function secretProblem(name, value) {
    const trimmed = name.trim();
    if (trimmed === "") return "Give the secret a name.";
    if (trimmed.length > SECRET_NAME_MAX)
        return "A secret's name can have up to " + SECRET_NAME_MAX + " characters.";
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(trimmed))
        return "Use letters, digits, '_', '.' and '-', starting with a letter or digit.";
    if (value.length < SECRET_MIN_LENGTH) return "A secret needs " + SECRET_MIN_LENGTH + " characters or more.";
    if (value.length > SECRET_MAX_LENGTH) return "A secret can be up to " + SECRET_MAX_LENGTH + " characters.";
    return "";
}

/** The line under the list for entries of omp's secrets file it does not list (`others`), or "" for none. */
export function otherSecretsWords(list) {
    if (list.others === 0) return "";
    return (list.others === 1 ? "1 more entry" : list.others + " more entries") + " of " + list.path + " " +
        (list.others === 1 ? "is" : "are") + " not listed: patterns, or secrets written there without a name.";
}

/** Text made safe to show in a styled label. */
export function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
