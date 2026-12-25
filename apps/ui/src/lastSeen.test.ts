import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * This browser's storage as the tests see it, each entry one of its own keys as in a browser; `refuse` makes every write
 * fail, as a full or blocked storage does.
 */
function storage(refuse = false) {
  const items: Record<string, string> = {};
  const calls: Record<string, unknown> = {
    getItem: (key: string) => items[key] ?? null,
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error("QuotaExceededError");
      items[key] = value;
    },
    removeItem: (key: string) => void delete items[key],
  };
  return new Proxy(items, {
    get: (_, key: string) => calls[key] ?? items[key],
    set: (_, key: string, value) => {
      calls[key] = value;
      return true;
    },
  });
}

/** The module as a page loads it: a fresh import is a reload, with nothing kept in memory. */
async function load() {
  return (await reload()).lastSeen;
}

const reload = async () => {
  vi.resetModules();
  return import("./lastSeen");
};

const numbers = (stored: unknown) =>
  Array.isArray(stored) && stored.every((each) => typeof each === "number")
    ? (stored as number[])
    : undefined;

describe("lastSeen", () => {
  beforeEach(() => vi.stubGlobal("localStorage", storage()));
  afterEach(() => vi.unstubAllGlobals());

  test("a value kept with a check is there after a reload; one storage holds that fails its check is not", async () => {
    (await load())("models", numbers).set([1, 2, 3]);
    const reloaded = await load();
    expect(reloaded("models", numbers).get()).toEqual([1, 2, 3]);

    localStorage.setItem("omp-app.ui.last.models", JSON.stringify(["written by an older app"]));
    expect((await load())("models", numbers).get()).toBeUndefined();
    localStorage.setItem("omp-app.ui.last.models", "{not json");
    expect((await load())("models", numbers).get()).toBeUndefined();
  });

  test("a value kept without a check stays in the page only", async () => {
    const lastSeen = await load();
    lastSeen<string>("hub").set("roles");
    expect(lastSeen<string>("hub").get()).toBe("roles");
    expect(localStorage.getItem("omp-app.ui.last.hub")).toBeNull();
    expect((await load())<string>("hub").get()).toBeUndefined();
  });

  test("a value no schema describes is read back after a reload, and not by the next version of the app", async () => {
    const first = await reload();
    first.lastSeenVersion("build-1");
    first.ownLastSeen<string[]>("commands").set(["/compact"]);
    const same = await reload();
    same.lastSeenVersion("build-1");
    expect(same.ownLastSeen("commands").get()).toEqual(["/compact"]);
    const next = await reload();
    next.lastSeenVersion("build-2");
    expect(next.ownLastSeen("commands").get()).toBeUndefined();
  });

  test("of one value a chat, the device keeps those of the chats shown last", async () => {
    const { ownLastSeenOf } = await reload();
    const usage = ownLastSeenOf<number>("usage", 2);
    usage("a").set(1);
    usage("b").set(2);
    usage("a").set(3);
    usage("c").set(4);
    const again = (await reload()).ownLastSeenOf<number>("usage", 2);
    expect(["a", "b", "c"].map((id) => again(id).get())).toEqual([3, undefined, 4]);
    // Nothing of the one let go stays behind in the storage.
    expect(localStorage.getItem("omp-app.ui.last.usage:b")).toBeNull();
  });

  test("a full storage lets the oldest copies go for what the page needs, and no more of them than it takes", async () => {
    const { lastSeen, lastSeenOf, writeOverCopies } = await reload();
    lastSeen("models", numbers).set([1]);
    const jobs = lastSeenOf("jobs", 50, numbers);
    localStorage.setItem("omp-app.ui.last.jobs:before-the-limit", "[1]");
    for (const chat of ["a", "b", "c"]) jobs(chat).set([1]);
    localStorage.setItem("drafts", "the person's own");
    const kept = localStorage as unknown as Record<string, string>;
    // Room for as many entries as there are now, less two: a new one needs three to go.
    const room = Object.keys(kept).length - 2;
    const write = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (key, value) => {
      if (Object.keys(kept).length >= room) throw new Error("QuotaExceededError");
      write(key, value);
    };
    writeOverCopies(localStorage, "tabs", "the layout");
    expect(localStorage.getItem("tabs")).toBe("the layout");
    expect(
      ["before-the-limit", "a", "b", "c"].map((id) => kept[`omp-app.ui.last.jobs:${id}`]),
    ).toEqual([undefined, undefined, undefined, "[1]"]);
    expect(kept["omp-app.ui.last.models"]).toBe("[1]");
    expect(kept.drafts).toBe("the person's own");
  });

  test("a storage that takes nothing at all leaves the page standing", async () => {
    vi.stubGlobal("localStorage", storage(true));
    const { writeOverCopies } = await reload();
    expect(() => writeOverCopies(localStorage, "tabs", "the layout")).not.toThrow();
  });

  test("a storage that refuses the write leaves the value in the page", async () => {
    vi.stubGlobal("localStorage", storage(true));
    const lastSeen = await load();
    lastSeen("models", numbers).set([4]);
    expect(lastSeen("models", numbers).get()).toEqual([4]);
  });
});
