import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient } from "@omp-app/client";
import type { SessionFilePath, ThreadId } from "@omp-app/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The browser's IndexedDB, as an in-memory map (the test page has none).
const db = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  get: async (key: string) => db.get(key),
  set: async (key: string, value: unknown) => void db.set(key, value),
  del: async (key: string) => void db.delete(key),
  clear: async () => db.clear(),
}));

const { prefetchWindow, refreshKeptWindow } = await import("./prefetch");
const { cachedWindow, keepWindow, openInPage } = await import("./windowCache");

const entry = (id: string) => ({ type: "message", id }) as unknown as SessionEntry;

function fakeClient(entries: readonly SessionEntry[], since: "found" | "missing" = "missing") {
  const readEntryWindow = vi.fn(async () => ({ entries, hasOlder: true, since }));
  const client = {
    roundTripMs: () => undefined,
    welcomeMs: () => undefined,
    kbPerSecond: () => undefined,
    hasCapability: () => true,
    port: () => ({ readEntryWindow }),
  } as unknown as AppClient;
  return { client, readEntryWindow };
}

const A = "chat-a" as ThreadId;
const B = "chat-b" as ThreadId;
const file = "/chats/a.jsonl" as SessionFilePath;

describe("refreshKeptWindow", () => {
  beforeEach(() => {
    db.clear();
    // A computer's page: the window read is a computer's size.
    vi.stubGlobal("document", { documentElement: { hasAttribute: () => true } });
    vi.stubGlobal("window", { location: { pathname: "/" } });
  });

  it("writes a kept chat's newer window, keeping its place among the kept chats", async () => {
    keepWindow(A, { entries: [entry("old")], hasOlder: false });
    keepWindow(B, { entries: [entry("b")], hasOlder: false });
    const { client, readEntryWindow } = fakeClient([entry("old"), entry("reply")]);

    await refreshKeptWindow(client, A, file);

    expect(readEntryWindow).toHaveBeenCalledWith(expect.objectContaining({ sessionFile: file }));
    expect((await cachedWindow(A))?.entries.map((each) => each.id)).toEqual(["old", "reply"]);
    expect((await cachedWindow(A))?.hasOlder).toBe(true);
    // B was opened after A: A stays the one to go first.
    expect(db.get("order")).toEqual([A, B]);
  });

  it("reads only what came after the kept copy, and joins it", async () => {
    keepWindow(A, { entries: [entry("first"), entry("old")], hasOlder: false });
    const { client, readEntryWindow } = fakeClient([entry("reply")], "found");

    await refreshKeptWindow(client, A, file);

    expect(readEntryWindow).toHaveBeenCalledWith(expect.objectContaining({ since: "old" }));
    const kept = await cachedWindow(A);
    expect(kept?.entries.map((each) => each.id)).toEqual(["first", "old", "reply"]);
    // What the server says of older entries is about what it sent: the kept copy still starts the chat.
    expect(kept?.hasOlder).toBe(false);
  });

  it("reads nothing for a chat this browser keeps no copy of", async () => {
    const { client, readEntryWindow } = fakeClient([entry("reply")]);

    await refreshKeptWindow(client, A, file);

    expect(readEntryWindow).not.toHaveBeenCalled();
    expect(await cachedWindow(A)).toBeUndefined();
  });

  it("reads nothing for a chat this page has open: the chat reads its own again when its turn ends", async () => {
    keepWindow(A, { entries: [entry("old")], hasOlder: false });
    const close = openInPage({ threadId: A });
    const { client, readEntryWindow } = fakeClient([entry("reply")]);

    await refreshKeptWindow(client, A, file);
    expect(readEntryWindow).not.toHaveBeenCalled();

    // Closed in the page, it is read again like any kept chat.
    close();
    await refreshKeptWindow(client, A, file);
    expect(readEntryWindow).toHaveBeenCalledTimes(1);
  });

  it("leaves out a chat forgotten while its window was read", async () => {
    keepWindow(A, { entries: [entry("old")], hasOlder: false });
    const { client, readEntryWindow } = fakeClient([entry("reply")]);
    readEntryWindow.mockImplementationOnce(async () => {
      db.delete(`chat:${A}`);
      db.set("order", []);
      return { entries: [entry("reply")], hasOlder: false, since: "missing" };
    });

    await refreshKeptWindow(client, A, file);

    expect(await cachedWindow(A)).toBeUndefined();
  });
});

describe("prefetchWindow", () => {
  beforeEach(() => {
    db.clear();
    vi.stubGlobal("document", { documentElement: { hasAttribute: () => true } });
    vi.stubGlobal("window", { location: { pathname: "/" } });
  });

  it("reads nothing ahead for a chat this page is opening (the pointer still on its row)", async () => {
    const C = "chat-c" as ThreadId;
    const close = openInPage({ threadId: C });
    const { client, readEntryWindow } = fakeClient([entry("reply")]);

    prefetchWindow(client, C, file);
    // Closed in the page, resting on its row reads it ahead: that read alone.
    close();
    prefetchWindow(client, C, file);
    await vi.waitFor(() => expect(readEntryWindow).toHaveBeenCalled());
    expect(readEntryWindow).toHaveBeenCalledTimes(1);
  });
});
