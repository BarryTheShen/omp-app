import type { AppClient } from "@omp-app/client";
import type {
  SessionEntryWindow,
  SessionFile,
  SessionFilePath,
  ThreadId,
} from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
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

const { browserCopies, prefetchWindow } = await import("./prefetch");
const { GrownChats, refreshListed } = await import("./keepCurrent");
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

/** A row of the list for a chat whose file is at `version`. */
const row = (id: ThreadId, version = "2", turn = "idle") =>
  ({
    id,
    sessionFile: `/chats/${id}.jsonl`,
    updatedAt: version,
    sizeBytes: 1,
    turn,
  }) as unknown as SessionFile;
const idsOf = async (id: ThreadId) => (await cachedWindow(id))?.entries.map((each) => each.id);

describe("the copies of chats that are not on screen", () => {
  beforeEach(() => {
    db.clear();
    // A computer's page: the window read is a computer's size.
    vi.stubGlobal("document", { documentElement: { hasAttribute: () => true } });
    vi.stubGlobal("window", { location: { pathname: "/" } });
  });

  /** A server that has "reply" after whatever a copy ends with; the files of `leftOut` its answer has no room for. */
  function server(leftOut: readonly string[] = []) {
    const readEntryWindows = vi.fn(async (args: { windows: { sessionFile: string }[] }) => ({
      windows: args.windows.map(({ sessionFile }) =>
        leftOut.includes(sessionFile)
          ? null
          : { entries: [entry("reply")], hasOlder: true, since: "found" },
      ),
    }));
    const readEntryWindow = vi.fn(async () => ({
      entries: [entry("whole")],
      hasOlder: true,
      since: "missing",
    }));
    const client = {
      hasCapability: () => true,
      connectionState: "open",
      port: () => ({ readEntryWindow, readEntryWindows }),
    } as unknown as AppClient;
    return { client, readEntryWindow, readEntryWindows };
  }

  it("the list's changed chats are read in one go from where their copies end, and a chat never opened here whole", async () => {
    keepWindow(A, { entries: [entry("first"), entry("old")], hasOlder: false });
    keepWindow(B, { entries: [entry("b")], hasOlder: false });
    const C = "chat-c" as ThreadId;
    const { client, readEntryWindow, readEntryWindows } = server();
    const copies = browserCopies(client);
    const quiet = vi.fn(async () => undefined);

    expect(
      await refreshListed(client, copies, [row(A), row(B), row(C)], { beforeWhole: quiet }),
    ).toBe(3);

    expect(readEntryWindows).toHaveBeenCalledTimes(1);
    expect(readEntryWindows.mock.calls[0]?.[0].windows).toMatchObject([
      { sessionFile: "/chats/chat-a.jsonl", since: "old" },
      { sessionFile: "/chats/chat-b.jsonl", since: "b" },
    ]);
    // A whole window waits until the link is free.
    expect([quiet.mock.calls.length, readEntryWindow.mock.calls.length]).toEqual([1, 1]);
    expect(await idsOf(A)).toEqual(["first", "old", "reply"]);
    // What the server says of older entries is about what it sent: the copy still starts the chat.
    expect((await cachedWindow(A))?.hasOlder).toBe(false);
    expect(await idsOf(C)).toEqual(["whole"]);
    // A chat kept already keeps its place: B was opened after A.
    expect(db.get("order")).toEqual([A, B, C]);

    // Nothing is read again until the list says a file changed.
    expect(await refreshListed(client, copies, [row(A), row(B), row(C)])).toBe(0);
    expect(await refreshListed(client, copies, [row(A, "3"), row(B), row(C)])).toBe(1);
  });

  it("chats that grew are read together; one the answer had no room for is asked again, one never kept is not", async () => {
    keepWindow(A, { entries: [entry("old")], hasOlder: false });
    keepWindow(B, { entries: [entry("b")], hasOlder: false });
    const { client, readEntryWindows } = server(["/chats/chat-b.jsonl"]);
    const grown = new GrownChats(client, browserCopies(client));
    for (const id of [A, B, "chat-c" as ThreadId]) grown.add(row(id));

    grown.read();
    await vi.waitFor(async () => expect(await idsOf(A)).toEqual(["old", "reply"]));
    await new Promise((done) => setTimeout(done, 5));
    grown.read();
    await vi.waitFor(() => expect(readEntryWindows).toHaveBeenCalledTimes(2));
    expect(readEntryWindows.mock.calls.map(([args]) => args.windows.length)).toEqual([2, 1]);
    expect(readEntryWindows.mock.calls[1]?.[0].windows).toMatchObject([{ since: "b" }]);
  });

  it("reads nothing for a chat this page has open: the chat reads its own", async () => {
    keepWindow(A, { entries: [entry("old")], hasOlder: false });
    const close = openInPage({ threadId: A });
    const { client, readEntryWindow, readEntryWindows } = server();
    const copies = browserCopies(client);
    expect(await refreshListed(client, copies, [row(A)])).toBe(0);
    expect([readEntryWindow.mock.calls.length, readEntryWindows.mock.calls.length]).toEqual([0, 0]);
    close();
    expect(await refreshListed(client, copies, [row(A)])).toBe(1);
  });

  it("what the chat kept itself meanwhile is not joined twice, and a chat deleted meanwhile stays gone", async () => {
    const { client } = server();
    const copies = browserCopies(client);
    const more = {
      entries: [{ type: "message", id: "reply" }],
      hasOlder: true,
      since: "found",
    } as unknown as SessionEntryWindow;
    keepWindow(A, { entries: [entry("old"), entry("reply")], hasOlder: false });
    await copies.keep(A, more);
    expect(await idsOf(A)).toEqual(["old", "reply"]);
    await copies.keep(B, more);
    expect(await cachedWindow(B)).toBeUndefined();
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
