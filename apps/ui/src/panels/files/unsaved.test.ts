import type { FileHash } from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  createStore: () => null,
  get: async (key: string) => kept.get(key),
  set: async (key: string, value: unknown) => void kept.set(key, value),
  del: async (key: string) => void kept.delete(key),
}));

import { type Edited, keepEdits, keptEdits, moveEdits, unsavedKey } from "./unsaved";

const HASH = "a".repeat(64) as FileHash;
const KEY = unsavedKey("/work", "notes.md");
const loading: Edited = { known: false, dirty: false, mine: "", baseHash: null };
const typed: Edited = { known: true, dirty: true, mine: "typed", baseHash: HASH };

describe("a file's edits that are not saved", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    kept.clear();
  });
  afterEach(() => vi.useRealTimers());

  it("stay kept while the file is still on its way, however long it takes", async () => {
    kept.set(KEY, { text: "typed before", hash: HASH });
    const stop = keepEdits(KEY, () => loading);
    await vi.advanceTimersByTimeAsync(30_000);
    stop();
    expect(await keptEdits(KEY)).toEqual({ text: "typed before", hash: HASH });
  });

  it("are kept as the file goes, also the last two seconds of them", async () => {
    keepEdits(KEY, () => typed)();
    expect(await keptEdits(KEY)).toEqual({ text: "typed", hash: HASH });
  });

  it("are not another view's to drop: the side panel shows the file that is edited over the chat", async () => {
    const beside = keepEdits(KEY, () => ({ ...typed, dirty: false, mine: "" }));
    keepEdits(KEY, () => typed)();
    await vi.advanceTimersByTimeAsync(10_000);
    beside();
    expect(await keptEdits(KEY)).toEqual({ text: "typed", hash: HASH });
  });

  it("go along when the file is renamed or moved, and do not come back in another file of its old name", async () => {
    const renamed = unsavedKey("/work", "plan.md");
    const stop = keepEdits(KEY, () => typed);
    await vi.advanceTimersByTimeAsync(2_000);
    moveEdits(KEY, renamed);
    stop();
    expect(await keptEdits(renamed)).toEqual({ text: "typed", hash: HASH });
    expect(await keptEdits(KEY)).toBeUndefined();
    // A new file of the old name keeps its own.
    keepEdits(KEY, () => ({ ...typed, mine: "another file" }))();
    expect(await keptEdits(KEY)).toEqual({ text: "another file", hash: HASH });
    expect(await keptEdits(renamed)).toEqual({ text: "typed", hash: HASH });
  });

  it("are forgotten once the file holds them", async () => {
    let now = typed;
    const stop = keepEdits(KEY, () => now);
    await vi.advanceTimersByTimeAsync(2_000);
    now = { ...typed, dirty: false };
    await vi.advanceTimersByTimeAsync(2_000);
    stop();
    expect(await keptEdits(KEY)).toBeUndefined();
  });
});
