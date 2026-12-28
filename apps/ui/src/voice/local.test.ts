import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  createStore: () => null,
  get: async (key: string) => kept.get(key),
  set: async (key: string, value: unknown) => void kept.set(key, value),
  del: async (key: string) => void kept.delete(key),
  entries: async () => [...kept],
}));

/** The browser's locks, shared by its windows: one holder of a name at a time. */
function browserLocks() {
  const holders = new Map<string, { readonly gone: Promise<void>; readonly free: () => void }>();
  return {
    request: async (name: string, ...rest: unknown[]): Promise<unknown> => {
      const work = rest.at(-1) as (lock: object | null) => unknown;
      const ifFree = (rest[0] as { ifAvailable?: boolean }).ifAvailable === true;
      if (ifFree && holders.has(name)) return work(null);
      for (let holder = holders.get(name); holder !== undefined; holder = holders.get(name))
        await holder.gone;
      const { promise: gone, resolve } = Promise.withResolvers<void>();
      const free = (): void => {
        holders.delete(name);
        resolve();
      };
      holders.set(name, { gone, free });
      try {
        return await work({ name });
      } finally {
        free();
      }
    },
    /** The window that held `name` is gone: the browser frees it. */
    drop: (name: string): void => holders.get(name)?.free(),
  };
}

type Local = typeof import("./local");
/** A window of the app: its own copy of the module, over the browser's one store and locks. */
async function openWindow(): Promise<Local> {
  vi.resetModules();
  return import("./local");
}
const second = new Int16Array(16_000).fill(1);

describe("a recording another window of the app is making", () => {
  let locks: ReturnType<typeof browserLocks>;
  beforeEach(() => {
    kept.clear();
    locks = browserLocks();
    vi.stubGlobal("navigator", { locks });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("goes on when the app is opened a second time", async () => {
    const records = await openWindow();
    await records.beginRecording("r1", 1);
    await records.keepPiece("r1", 1, 0, second);
    await records.keepPartial("r1", 1, 1, second);
    const other = await openWindow();
    expect(await other.recoverUnfinished()).toEqual([]);
    expect(kept.get("r1/recording")).toEqual({ id: "r1", startedAt: 1, kept: 1 });
    expect(kept.has("r1/piece/00001")).toBe(false);
    // Its own end counts its pieces, and the other window has nothing left to end.
    await records.keepPiece("r1", 1, 1, second);
    await records.endRecording("r1", 1, 2);
    expect(kept.get("r1/recording")).toEqual({ id: "r1", startedAt: 1, pieceCount: 2 });
  });

  it("is ended by the other window once the one that made it is gone", async () => {
    const records = await openWindow();
    await records.beginRecording("r1", 1);
    await records.keepPartial("r1", 1, 0, second);
    const other = await openWindow();
    const later: string[] = [];
    await other.recoverUnfinished((id) => later.push(id));
    expect(later).toEqual([]);
    locks.drop("omp-app-voice:r1");
    await vi.waitFor(() => expect(later).toEqual(["r1"]));
    expect(kept.get("r1/recording")).toEqual({ id: "r1", startedAt: 1, pieceCount: 1 });
  });
});

describe("a recording a page left behind", () => {
  beforeEach(() => kept.clear());
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["with the browser's locks", () => ({ locks: browserLocks() })],
    ["in a browser without them", () => ({})],
  ])("is ended with the piece in the making as its last, %s", async (_name, navigator) => {
    vi.stubGlobal("navigator", navigator());
    kept.set("r1/recording", { id: "r1", startedAt: 1, kept: 1 });
    kept.set("r1/partial", {
      recordingId: "r1",
      startedAt: 1,
      index: 1,
      wav: new Uint8Array(20_000),
    });
    const page = await openWindow();
    expect(await page.recoverUnfinished()).toEqual(["r1"]);
    expect(kept.has("r1/piece/00001")).toBe(true);
    expect(kept.get("r1/recording")).toEqual({ id: "r1", startedAt: 1, pieceCount: 2 });
  });
});

describe("what this device still has to send", () => {
  beforeEach(() => kept.clear());

  it("goes with the pieces kept while an earlier one waited for the line", async () => {
    vi.stubGlobal("navigator", {});
    const records = await openWindow();
    vi.unstubAllGlobals();
    const line = Promise.withResolvers<void>();
    const taken: string[] = [];
    const client = {
      port: () => ({
        putPiece: async ({ recordingId, index }: { recordingId: string; index: number }) => {
          await line.promise;
          taken.push(`${recordingId}/${index}`);
          return { complete: true };
        },
        finish: async ({ pieceCount }: { pieceCount: number }) => {
          taken.push(`${pieceCount} pieces`);
        },
      }),
    } as unknown as Parameters<Local["drain"]>[0];
    await records.keepPiece("r1", 1, 0, second);
    const first = records.drain(client);
    await records.keepPiece("r1", 1, 1, second);
    await records.endRecording("r1", 1, 2);
    const next = records.drain(client);
    line.resolve();
    await Promise.all([first, next]);
    expect(taken).toEqual(["r1/0", "r1/1", "2 pieces"]);
  });
});
