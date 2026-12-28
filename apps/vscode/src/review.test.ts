import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Tab } from "vscode";
import { Reviews } from "./review";

/** VS Code's tabs, as far as a change's diff needs them: `vscode.diff` opens one, and closing or moving one is told. */
const editor = vi.hoisted(() => {
  class TabInputTextDiff {
    constructor(readonly modified: { readonly scheme: string; readonly path: string }) {}
  }
  const listeners = new Set<(event: { closed: unknown[] }) => void>();
  const group = { tabs: [] as { input: TabInputTextDiff }[] };
  return {
    TabInputTextDiff,
    group,
    listeners,
    close: (tabs: unknown[]) => {
      group.tabs = group.tabs.filter((tab) => !tabs.includes(tab));
      for (const tell of listeners) tell({ closed: tabs });
    },
  };
});

vi.mock("vscode", () => ({
  TabInputTextDiff: editor.TabInputTextDiff,
  Uri: { from: (parts: object) => parts },
  commands: {
    executeCommand: async (
      _name: string,
      _left: unknown,
      right: { scheme: string; path: string },
    ) => void editor.group.tabs.push({ input: new editor.TabInputTextDiff(right) }),
  },
  window: {
    showInformationMessage: () => new Promise(() => undefined),
    tabGroups: {
      all: [editor.group],
      close: async (tabs: Tab[]) => editor.close(tabs),
      onDidChangeTabs: (listener: (event: { closed: unknown[] }) => void) => {
        editor.listeners.add(listener);
        return { dispose: () => editor.listeners.delete(listener) };
      },
      onDidChangeTabGroups: () => ({ dispose: () => undefined }),
    },
  },
}));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function asked() {
  let answer: boolean | undefined;
  const reviews = new Reviews();
  void reviews.ask("src/a.ts", "a", "b", new AbortController().signal).then((is) => {
    answer = is;
  });
  await vi.advanceTimersByTimeAsync(0);
  return { answer: () => answer, tabs: [...editor.group.tabs] };
}

test("a change whose diff is closed is rejected, not waited on for ever", async () => {
  const change = await asked();
  expect(change.tabs).toHaveLength(1);
  editor.close(change.tabs);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(change.answer()).toBe(false);
  expect(editor.listeners.size).toBe(0);
});

test("a diff moved to another group still waits for its answer", async () => {
  const change = await asked();
  editor.close(change.tabs);
  await vi.advanceTimersByTimeAsync(50);
  editor.group.tabs.push(...change.tabs);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(change.answer()).toBeUndefined();
});
