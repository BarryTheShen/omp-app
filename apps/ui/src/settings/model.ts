import type { ConfigEntry, ConfigWriteLayer } from "@omp-app/contracts";
import { OMP } from "../ompName";
import type { SettingDef, SettingsTab } from "./data";

/** The settings in force for the page's scope, by key, as the config store lists them. */
export type Entries = ReadonlyMap<string, ConfigEntry>;

/** A setting's value in force: what a settings file, a variable or omp's default gives it. A secret's is never sent. */
export function inForce(def: SettingDef, entries: Entries): unknown {
  const entry = entries.get(def.key);
  if (entry === undefined) return def.default;
  if (entry.secret) return undefined;
  return entry.value ?? def.default;
}

/** Set in the scope's own settings file (every folder's, or this folder's): the row's changed dot and its Reset. */
export function changedHere(entry: ConfigEntry | undefined, layer: ConfigWriteLayer): boolean {
  if (entry === undefined || entry.source !== layer) return false;
  return entry.secret ? entry.isSet : entry.value !== null;
}

type Read = (key: string) => unknown;

/** omp's named conditions for showing a setting (omp's `config/settings-ui.ts`), over the values in force. */
const CONDITIONS: Readonly<Record<string, (read: Read, entries: Entries) => boolean>> = {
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
    return (
      read("display.usage.enabled") === true &&
      Array.isArray(items) &&
      items.some((item) => typeof item === "string" && item.startsWith("request."))
    );
  },
  // omp edits these lists in the global file only: a folder's own list is not offered there.
  contextFilesExtraNotProject: (_read, entries) =>
    entries.get("contextFiles.extra")?.source !== "project",
  restrictedFoldersNotProject: (_read, entries) =>
    entries.get("tools.restrictedFolders")?.source !== "project",
  perCallModelAllowNotProject: (_read, entries) =>
    entries.get("task.perCallModelAllow")?.source !== "project",
  unpausedProvidersNotProject: (_read, entries) =>
    entries.get("auth.unpausedProviders")?.source !== "project",
};

/** Whether omp would show the setting now; a condition this copy does not know shows it. */
export function shown(def: SettingDef, read: Read, entries: Entries): boolean {
  if (def.condition === undefined) return true;
  const test = CONDITIONS[def.condition];
  return test === undefined || test(read, entries);
}

/** A value in words, as "Changed from default: …" says it. */
export function valueText(def: SettingDef, value: unknown): string {
  if (value === undefined || value === null || value === "") return "not set";
  if (typeof value === "boolean") return value ? "on" : "off";
  if (Array.isArray(value)) return value.length === 0 ? "none" : value.map(String).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  const choice = choicesOf(def).find((one) => one.value === choiceNow(def, value));
  return choice?.label ?? String(value);
}

/** Whether a setting answers a search (already trimmed and lower-cased): its label, its description or its key. */
export function matches(def: SettingDef, query: string): boolean {
  return `${def.label}\n${def.description}\n${def.key}`.toLowerCase().includes(query);
}

/** A letter or two finds hundreds of settings, and drawing them all holds the page up at each key typed. */
const FOUND_AT_FIRST = 40;

/** The finds a search shows before the rest are asked for: those named so first, in omp's order as they stand. */
export function firstFound(found: readonly SettingDef[], query: string): readonly SettingDef[] {
  if (found.length <= FOUND_AT_FIRST) return found;
  const named = (def: SettingDef): boolean => def.label.toLowerCase().includes(query);
  const first = new Set(
    [...found.filter(named), ...found.filter((def) => !named(def))].slice(0, FOUND_AT_FIRST),
  );
  return found.filter((def) => first.has(def));
}

/** A tab's settings in its sections: the unsectioned first, then omp's order, then any section omp does not list. */
export function sections(
  tab: SettingsTab,
  defs: readonly SettingDef[],
): readonly { readonly group: string | null; readonly defs: readonly SettingDef[] }[] {
  const order = [null, ...tab.groups];
  for (const def of defs) if (!order.includes(def.group)) order.push(def.group);
  return order
    .map((group) => ({ group, defs: defs.filter((def) => def.group === group) }))
    .filter((section) => section.defs.length > 0);
}

export interface Choice {
  readonly value: string;
  readonly label: string;
}

/** A value omp gives no label, as words: `one-at-a-time` reads "One at a time". */
const inWords = (value: string): string => {
  const words = value.replaceAll(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What a setting picks from: omp's list for it, an enum's values, or the only entries a list takes. */
export function choicesOf(def: SettingDef): readonly Choice[] {
  return (
    def.choices ??
    (def.values ?? def.items ?? []).map((value) => ({ value, label: inWords(value) }))
  );
}

/** What omp's choice "Default" of a number stands for (`compaction.thresholdPercent`). */
const OMPS_OWN = -1;

/** The choice a value is, as its list has it: a number's choices carry it as text, and omp's own -1 is "default". */
export function choiceNow(def: SettingDef, value: unknown): string {
  if (value === undefined || value === null) return "";
  if (def.type === "number" && Number(value) === OMPS_OWN) {
    const { choices = [] } = def;
    if (choices.some((choice) => choice.value === "default")) return "default";
  }
  return String(value);
}

/** The value a choice is saved as. */
export function choiceValue(def: SettingDef, chosen: string): string | number {
  if (def.type !== "number") return chosen;
  return chosen === "default" ? OMPS_OWN : Number(chosen);
}

/** One of omp's settings that is `on` or `off` in words: a switch, as one that is true or false. */
export function onOff(def: SettingDef): boolean {
  const { values = [] } = def;
  return values.length === 2 && values.includes("on") && values.includes("off");
}

/** A list a line can stand for each entry of; one that holds anything but texts is JSON. */
export const allText = (value: unknown): boolean =>
  !Array.isArray(value) ||
  value.every((each) => typeof each === "string" || typeof each === "number");

/** A text typed in a field of its own, rather than a number, a choice or a switch. */
export function typed(def: SettingDef): boolean {
  return def.type === "string" && def.secret !== true && choicesOf(def).length === 0;
}

/**
 * A page's settings, those only omp's terminal reads apart: they change nothing in this app, and stood between the ones
 * that do (49 of Appearance's 64).
 */
export function forTerminal(defs: readonly SettingDef[]): {
  readonly here: readonly SettingDef[];
  readonly terminal: readonly SettingDef[];
} {
  return {
    here: defs.filter((def) => def.terminalOnly !== true),
    terminal: defs.filter((def) => def.terminalOnly === true),
  };
}

/** The fold over those: its title and what it says of them. */
export const TERMINAL_FOLD = {
  title: `Only in ${OMP}'s terminal`,
  words: `How ${OMP} looks and works when you run it in a terminal. Chats in this app do not use these.`,
} as const;

/** omp's description in parts: what it puts between backticks is code, and is shown as such without them. */
export function codeParts(
  text: string,
): readonly { readonly text: string; readonly code: boolean }[] {
  const parts: { text: string; code: boolean }[] = [];
  let at = 0;
  for (const match of text.matchAll(/(^|[^`])`([^`]+)`(?!`)/g)) {
    const from = match.index + (match[1] ?? "").length;
    if (from > at) parts.push({ text: text.slice(at, from), code: false });
    parts.push({ text: match[2] ?? "", code: true });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), code: false });
  return parts;
}

/** A choice shown as a segmented switch (a few short choices) rather than a menu, on the web and on the phone. */
export function segmented(choices: readonly Choice[]): boolean {
  return choices.length <= 3 && choices.every((choice) => choice.label.length <= 14);
}

/** A control that takes the row's width, under its words (lists and JSON). */
export function wide(def: SettingDef): boolean {
  return !def.secret && (def.type === "array" || def.type === "record");
}

/**
 * A control with no room beside its label on a phone: a text, a secret, or choices side by side that are long together.
 * There it stands under the words.
 */
export function roomy(def: SettingDef): boolean {
  if (wide(def) || onOff(def)) return false;
  if (def.secret === true || typed(def)) return true;
  const choices = choicesOf(def);
  return (
    choices.length > 0 &&
    segmented(choices) &&
    choices.reduce((sum, { label }) => sum + label.length, 0) > 16
  );
}
