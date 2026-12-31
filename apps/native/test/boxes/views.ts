/**
 * The web app's views but those of the message box draw nothing here: each stands under its name. A file that exports
 * anything but views stays as it is.
 */
import { mock } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useSyncExternalStore } from "react";
import { whose } from "../pages/clock";

const ui = resolve(import.meta.dir, "../../../ui/src");
/** From the page's middle to the field that is typed in. */
const REAL = ["place/Middle", "place/ShownChat", "chat/ChatPane", "chat/Composer"].concat([
  "chat/MessageBox",
  "chat/BoxField",
  "panels/workbench/WorkbenchBox",
]);
const nothing = () => null;

for (const name of readdirSync(ui, { recursive: true }) as string[]) {
  if (!name.endsWith(".tsx") || name.includes(".test.") || REAL.includes(name.slice(0, -4)))
    continue;
  const source = readFileSync(`${ui}/${name}`, "utf8");
  const exported = [...source.matchAll(/^export (?:async )?(?:function|const|class|let) (\w+)/gm)];
  const names = exported.map(([, each]) => each as string);
  const listed = [...source.matchAll(/^export \{([^}]*)\}/gm)].flatMap(([, list = ""]) =>
    list.split(",").flatMap((each) => each.trim().split(" as ").at(-1) || []),
  );
  const all = [...names, ...listed].filter((each) => !each.startsWith("type "));
  if (!all.every((each) => /^[A-Z][a-z]/.test(each) && !each.endsWith("Context"))) continue;
  mock.module(`${ui}/${name}`, () => Object.fromEntries(all.map((each) => [each, () => null])));
}

/** A recording that is being made in the box of a page, by its run. */
const recording = new Set<string>();
const heard = new Set<() => void>();
export function records(isOn: boolean): void {
  const run = whose.getStore() ?? "";
  if (isOn) recording.add(run);
  else recording.delete(run);
  for (const listener of [...heard]) listener();
}
const hears = (listener: () => void): (() => void) => {
  heard.add(listener);
  return () => heard.delete(listener);
};
const voice = require(`${ui}/voice/useVoice.ts?as-it-is`) as object;
mock.module(`${ui}/voice/useVoice.ts`, () => ({
  ...voice,
  useVoiceInput: () => {
    const run = whose.getStore() ?? "";
    const recordingHere = useSyncExternalStore(hears, () => recording.has(run));
    const snapshot = { recovered: [] };
    return { available: false, recordingHere, start: nothing, elsewhere: false, snapshot };
  },
}));
/** The menu of `@`: open while one was just typed, with the row that is chosen next. */
export const menu = { row: null as { readonly link: string } | null };
mock.module(`${ui}/chat/useComposerMenu.ts`, () => ({
  useComposerMenu: (_: unknown, text: string, caret: number) => {
    const isOpen = /(?:^|\s)@$/.test(text.slice(0, caret));
    return {
      menu: isOpen ? { kind: "file", label: "Files", items: [{}], active: 0 } : null,
      move: nothing,
      dismiss: nothing,
      pick: () => {
        const { row } = menu;
        if (row === null) return null;
        const before = `${text.slice(0, caret - 1)}${row.link} `;
        return { text: before + text.slice(caret), caret: before.length };
      },
    };
  },
}));
