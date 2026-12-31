import type { ConfigEntry } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import type { SettingDef, SettingsTab } from "./data";
import {
  changedHere,
  choiceNow,
  choicesOf,
  choiceValue,
  codeParts,
  type Entries,
  firstFound,
  forTerminal,
  inForce,
  matches,
  onOff,
  sections,
  shown,
  valueText,
} from "./model";

test("a search that finds hundreds shows few at first, those named so before those that mention it", () => {
  const found = Array.from({ length: 300 }, (_, at) =>
    def({ key: `one.${at}`, label: at === 250 ? "Model role" : `Setting ${at}` }),
  );
  const first = firstFound(found, "model");
  expect(first).toHaveLength(40);
  expect(first.at(-1)?.label).toBe("Model role");
  expect(first[0]).toBe(found[0]);
  const few = found.slice(0, 40);
  expect(firstFound(few, "model")).toBe(few);
});

const plain = (key: string, value: unknown, source: ConfigEntry["source"]) =>
  ({ key, secret: false, value, source, overrides: [] }) as ConfigEntry;
const secret = (key: string, isSet: boolean, source: ConfigEntry["source"]) =>
  ({ key, secret: true, isSet, source, overrides: [] }) as ConfigEntry;
const def = (over: Partial<SettingDef> & { key: string }): SettingDef => ({
  tab: "memory",
  group: null,
  type: "boolean",
  label: over.key,
  description: "",
  ...over,
});

describe("settings rows", () => {
  test("a row is changed only where the scope's own file sets it", () => {
    expect(changedHere(plain("a", true, "global"), "global")).toBe(true);
    // Viewing one folder: the every-folder file's value is not this folder's change.
    expect(changedHere(plain("a", true, "global"), "project")).toBe(false);
    expect(changedHere(plain("a", true, "project"), "project")).toBe(true);
    expect(changedHere(plain("a", true, "default"), "global")).toBe(false);
    expect(changedHere(plain("a", true, "env"), "global")).toBe(false);
    expect(changedHere(undefined, "global")).toBe(false);
    // Removed, with nothing left to set it.
    expect(changedHere(plain("a", null, "global"), "global")).toBe(false);
    expect(changedHere(secret("k", true, "global"), "global")).toBe(true);
    expect(changedHere(secret("k", false, "global"), "global")).toBe(false);
  });

  test("the value in force falls back to omp's default; a secret's never shows", () => {
    const backend = def({ key: "memory.backend", type: "enum", default: "off" });
    expect(inForce(backend, new Map())).toBe("off");
    expect(
      inForce(
        backend,
        new Map([["memory.backend", plain("memory.backend", "hindsight", "global")]]),
      ),
    ).toBe("hindsight");
    expect(
      inForce(backend, new Map([["memory.backend", plain("memory.backend", null, "global")]])),
    ).toBe("off");
    const token = def({ key: "token", type: "string", secret: true });
    expect(inForce(token, new Map([["token", secret("token", true, "global")]]))).toBeUndefined();
  });

  test("omp's conditions read the values in force, defaults included; an unknown one shows the row", () => {
    const hindsight = def({ key: "hindsight.url", type: "string", condition: "hindsightActive" });
    const values = (backend: unknown) => (key: string) =>
      key === "memory.backend" ? backend : undefined;
    const none: Entries = new Map();
    expect(shown(hindsight, values("hindsight"), none)).toBe(true);
    expect(shown(hindsight, values("off"), none)).toBe(false);
    const autosave = def({
      key: "plan.autosaveDir",
      type: "string",
      condition: "planAutosaveEnabled",
    });
    const plan = (enabled: unknown, autosave: unknown) => (key: string) =>
      key === "plan.enabled" ? enabled : key === "plan.autosave" ? autosave : undefined;
    expect(shown(autosave, plan(true, true), none)).toBe(true);
    expect(shown(autosave, plan(true, false), none)).toBe(false);
    expect(shown(autosave, plan(false, true), none)).toBe(false);
    // omp edits this list in the global file only: hidden while a folder's own file sets it.
    const extra = def({
      key: "contextFiles.extra",
      type: "array",
      condition: "contextFilesExtraNotProject",
    });
    const folderSets: Entries = new Map([
      ["contextFiles.extra", plain("contextFiles.extra", ["a"], "project")],
    ]);
    expect(shown(extra, () => undefined, folderSets)).toBe(false);
    expect(shown(extra, () => undefined, none)).toBe(true);
    // omp's other folder-only lists and the prediction alternatives (omp's `settings-ui.ts`), once unknown here.
    const restricted = def({
      key: "tools.restrictedFolders",
      type: "array",
      condition: "restrictedFoldersNotProject",
    });
    const restrictedInFolder: Entries = new Map([
      ["tools.restrictedFolders", plain("tools.restrictedFolders", ["/x"], "project")],
    ]);
    expect(shown(restricted, () => undefined, restrictedInFolder)).toBe(false);
    expect(shown(restricted, () => undefined, none)).toBe(true);
    const alternatives = def({
      key: "composer.predictionAlternatives",
      type: "number",
      condition: "composerPredictionsEnabled",
    });
    const predictions = (on: unknown) => (key: string) =>
      key === "composer.predictions" ? on : undefined;
    expect(shown(alternatives, predictions(false), none)).toBe(false);
    expect(shown(alternatives, predictions(true), none)).toBe(true);
    expect(shown(def({ key: "x", condition: "someNewCondition" }), () => undefined, none)).toBe(
      true,
    );
  });

  test("a value in words names a choice by its label, a number's choice too", () => {
    const delay = def({
      key: "delay",
      type: "number",
      choices: [
        { value: "0", label: "Off" },
        { value: "30", label: "30 seconds" },
      ],
    });
    expect(valueText(delay, 30)).toBe("30 seconds");
    expect(valueText(delay, 45)).toBe("45");
    expect(valueText(def({ key: "on" }), false)).toBe("off");
    expect(valueText(def({ key: "list", type: "array" }), [])).toBe("none");
    expect(valueText(def({ key: "list", type: "array" }), ["a", "b"])).toBe("a, b");
    expect(valueText(def({ key: "text", type: "string" }), undefined)).toBe("not set");
  });

  test("search finds a label, a description or a key; sections keep omp's order", () => {
    const one = def({
      key: "goal.enabled",
      label: "Goal Mode",
      description: "Enable per-session goal mode",
    });
    expect(matches(one, "goal mode")).toBe(true);
    expect(matches(one, "per-session")).toBe(true);
    expect(matches(one, "goal.enabled")).toBe(true);
    expect(matches(one, "plan")).toBe(false);
    const tab: SettingsTab = {
      id: "memory",
      label: "Memory",
      lead: "",
      groups: ["General", "Hindsight"],
    };
    const listed = sections(tab, [
      def({ key: "h", group: "Hindsight" }),
      def({ key: "new", group: "Brand New" }),
      def({ key: "g", group: "General" }),
      def({ key: "top", group: null }),
    ]);
    expect(listed.map((section) => section.group)).toEqual([
      null,
      "General",
      "Hindsight",
      "Brand New",
    ]);
  });

  test("a value omp gives no label reads as words, and omp's own label stays", () => {
    const steering = def({
      key: "steeringMode",
      type: "enum",
      values: ["all", "one-at-a-time"],
      default: "one-at-a-time",
    });
    expect(choicesOf(steering).map(({ label }) => label)).toEqual(["All", "One at a time"]);
    expect(valueText(steering, steering.default)).toBe("One at a time");
    const labelled = def({
      key: "tier",
      type: "enum",
      values: ["none"],
      choices: [{ value: "none", label: "none at all" }],
    });
    expect(choicesOf(labelled).map(({ label }) => label)).toEqual(["none at all"]);
  });

  test("a number's choice Default is omp's -1, both ways", () => {
    const threshold = def({
      key: "compaction.thresholdPercent",
      type: "number",
      default: -1,
      choices: [
        { value: "default", label: "Default" },
        { value: "10", label: "10%" },
      ],
    });
    expect(choiceNow(threshold, -1)).toBe("default");
    expect(valueText(threshold, -1)).toBe("Default");
    expect(choiceValue(threshold, "default")).toBe(-1);
    expect(choiceNow(threshold, 10)).toBe("10");
    expect(choiceValue(threshold, "10")).toBe(10);
    // Without that choice, -1 is a number as any other.
    expect(choiceNow(def({ key: "n", type: "number" }), -1)).toBe("-1");
  });

  test("on and off in words is a switch; a third choice is not", () => {
    expect(onOff(def({ key: "ask.notify", type: "enum", values: ["on", "off"] }))).toBe(true);
    expect(onOff(def({ key: "x", type: "enum", values: ["auto", "on", "off"] }))).toBe(false);
    expect(onOff(def({ key: "y" }))).toBe(false);
  });

  test("what only the terminal reads is apart, in its order", () => {
    const defs = [
      def({ key: "a", terminalOnly: true }),
      def({ key: "b" }),
      def({ key: "c", terminalOnly: true }),
    ];
    expect(forTerminal(defs).here.map(({ key }) => key)).toEqual(["b"]);
    expect(forTerminal(defs).terminal.map(({ key }) => key)).toEqual(["a", "c"]);
  });

  test("what stands between backticks is code; a fence's three are left as they are", () => {
    expect(codeParts("Sent as `service_tier`.")).toEqual([
      { text: "Sent as ", code: false },
      { text: "service_tier", code: true },
      { text: ".", code: false },
    ]);
    expect(codeParts("`a``b`")).toEqual([{ text: "`a``b`", code: false }]);
    expect(codeParts("literal ``` rows, not ``` fences")).toEqual([
      { text: "literal ``` rows, not ``` fences", code: false },
    ]);
  });
});
