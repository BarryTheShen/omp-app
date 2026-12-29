import type { AppClient } from "@omp-app/client";
import type { WorkThreadId, WorkThreadList, WorkThreadSummary } from "@omp-app/contracts";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { harnessOf } from "../../chat/harness";
import { keepLastSeenIn } from "../../lastSeen";
import { editsOnTheWay } from "./threadEdits";
import {
  afterChange,
  filtered,
  freshThreadRead,
  keepOpenedThread,
  keepThreadRead,
  keptThreadRead,
  leftOf,
  loadKeptThreads,
  nested,
  preloadOpenThreads,
  readThread,
  setThreadKeep,
  sharedListOf,
  sinceText,
  startList,
  stillFirst,
  subsOf,
  tabName,
  threadFromMessage,
  withChange,
} from "./threads";

/** Each test has a device of its own, with nothing kept on it. */
beforeEach(() => {
  const items = new Map<string, string>();
  keepLastSeenIn({
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  });
});

/** A thread's summary as the server sends it, with what a test sets. */
const summary = (
  fields: Omit<Partial<WorkThreadSummary>, "id"> & { id: string },
): WorkThreadSummary =>
  ({
    title: "A thread",
    kind: "task",
    state: "open",
    owner: "chat-a",
    createdAt: 1,
    createdBy: { kind: "person" },
    updatedAt: 1,
    progress: null,
    unanswered: 0,
    links: [],
    last: null,
    entries: 1,
    ...fields,
  }) as WorkThreadSummary;

describe("the thread the dashboard shows by itself", () => {
  const groups = (...ids: string[]) => [{ threads: ids.map((id) => summary({ id })) }];
  test("stays while it is listed, whichever thread comes first by then", () => {
    expect(stillFirst(null, groups("a", "b"))).toBe("a");
    expect(stillFirst("a" as WorkThreadId, groups("b", "a"))).toBe("a");
    expect(stillFirst("a" as WorkThreadId, groups("b", "c"))).toBe("b");
    expect(stillFirst("a" as WorkThreadId, [])).toBeNull();
  });
});

describe("a tab's order", () => {
  test("pinned threads come first, the earliest pinned first; then what waits on you, then the newest", () => {
    const threads = [
      summary({ id: "new", updatedAt: 9 }),
      summary({ id: "waits", updatedAt: 8, unanswered: 1 }),
      summary({ id: "pinned-late", updatedAt: 7, pinnedAt: 50 }),
      summary({ id: "old", updatedAt: 6 }),
      summary({ id: "pinned-early", updatedAt: 5, pinnedAt: 20 }),
      summary({ id: "closed-pinned", updatedAt: 4, state: "closed", pinnedAt: 10 }),
      summary({ id: "closed", updatedAt: 3, state: "closed" }),
    ];
    expect(filtered(threads, "Open").map((thread) => thread.id)).toEqual([
      "pinned-early",
      "pinned-late",
      "waits",
      "new",
      "old",
    ]);
    expect(filtered(threads, "Closed").map((thread) => thread.id)).toEqual([
      "closed-pinned",
      "closed",
    ]);
  });
});

describe("a page's Workbench list", () => {
  /** A connection whose list answers when told to, and whose `changed` the test fires. */
  function connection() {
    const answers: ((list: unknown) => void)[] = [];
    const refusals: ((failure: Error) => void)[] = [];
    let changed: (payload: unknown) => void = () => undefined;
    const client = {
      harnesses: [],
      port: () => ({
        list: () =>
          new Promise((resolve, reject) => {
            answers.push(resolve);
            refusals.push(reject);
          }),
      }),
      subscribe: () =>
        Promise.resolve({
          onEvent: (listener: (payload: unknown) => void) => {
            changed = listener;
            return () => undefined;
          },
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
      hasCapability: () => false,
      onConnectionState: () => () => undefined,
    } as unknown as AppClient;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    return {
      client,
      answers,
      refusals,
      fire: (change: unknown = { id: null }) => changed(change),
      settle,
    };
  }

  test("a list the server refused once is read again by itself", async () => {
    vi.useFakeTimers();
    try {
      const { client, answers, refusals } = connection();
      const shared = sharedListOf(client);
      const stop = shared.subscribe(() => undefined);
      refusals[0]?.(new Error("The server is busy."));
      await vi.advanceTimersByTimeAsync(0);
      expect([shared.getSnapshot().missing, answers.length]).toEqual([true, 1]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(answers).toHaveLength(2);
      answers[1]?.({ threads: [], chats: [] });
      await vi.advanceTimersByTimeAsync(60_000);
      expect([shared.getSnapshot().missing, answers.length]).toEqual([false, 2]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  test("every part of the page shares one read, and changes during a read bring one more read, not one each", async () => {
    const { client, answers, fire, settle } = connection();
    const shared = sharedListOf(client);
    const stops = Array.from({ length: 6 }, () => shared.subscribe(() => undefined));
    await settle();
    expect(answers).toHaveLength(1);
    // An answer posts several entries: five changes while the first read is out.
    for (let n = 0; n < 5; n++) fire();
    expect(answers).toHaveLength(1);
    answers[0]?.({ threads: [] });
    await settle();
    expect(answers).toHaveLength(2);
    answers[1]?.({ threads: [] });
    await settle();
    expect(answers).toHaveLength(2);
    expect(shared.getSnapshot().list).toEqual({ threads: [] });
    for (const stop of stops) stop();
  });

  test("a change heard during a read stands over a list made before it", async () => {
    const { client, answers, fire, settle } = connection();
    const shared = sharedListOf(client);
    const stop = shared.subscribe(() => undefined);
    const titles = () => shared.getSnapshot().list?.threads.map(({ title }) => title);
    const named = (title: string) => summary({ id: "t1", title });
    await settle();
    fire({ id: "t1", summary: named("Its new name") });
    answers[0]?.({ chats: [{ threadId: "chat-a", title: "A" }], threads: [named("Its old name")] });
    await settle();
    expect(titles()).toEqual(["Its new name"]);
    expect(answers).toHaveLength(1);
    stop();
  });

  test("a change heard before the line dropped does not stand over the list read since", async () => {
    const { client, answers, fire, settle } = connection();
    const shared = sharedListOf(client);
    const stop = shared.subscribe(() => undefined);
    await settle();
    // The read goes again by itself on the next link, and is answered with what this page has not heard of.
    fire({ id: "t1", summary: summary({ id: "t1", entries: 2 }) });
    answers[0]?.({
      chats: [{ threadId: "chat-a", title: "A" }],
      threads: [summary({ id: "t1", entries: 3 })],
    });
    await settle();
    expect(shared.getSnapshot().list?.threads[0]?.entries).toBe(3);
    fire({ id: "t1", summary: summary({ id: "t1", entries: 3, seenAt: 9 }) });
    fire({ id: "t1", summary: summary({ id: "t1", entries: 3, seenAt: 4 }) });
    expect(shared.getSnapshot().list?.threads[0]?.seenAt).toBe(9);
    // Nor does an older answer to what was pressed here.
    shared.took(summary({ id: "t1", entries: 3, title: "As it was answered" }));
    expect(shared.getSnapshot().list?.threads[0]?.title).toBe("A thread");
    stop();
  });

  test("a thread this page holds is as the list has it: read on another device, it is not new here", async () => {
    const { client, answers, settle } = connection();
    const [before, now] = [
      summary({ id: "t1", entries: 1 }),
      summary({ id: "t1", entries: 1, seenAt: 9 }),
    ];
    keepThreadRead(client, before.id, { summary: before, entries: [{ id: "e1" } as never] });
    const stop = sharedListOf(client).subscribe(() => undefined);
    await settle();
    answers[0]?.({ chats: [], threads: [now] });
    await settle();
    expect(keptThreadRead(client, before.id)?.summary.seenAt).toBe(9);
    stop();
  });

  test("a thread sent again after a restart stays as the list has it by now; one not in it is in it at once", async () => {
    const { client, answers, settle } = connection();
    const shared = sharedListOf(client);
    const stop = shared.subscribe(() => undefined);
    await settle();
    answers[0]?.({
      chats: [{ threadId: "chat-a", title: "A" }],
      threads: [summary({ id: "t1", entries: 3 })],
    });
    await settle();
    shared.took(summary({ id: "t1", entries: 1 }));
    shared.took(summary({ id: "t2", entries: 1 }));
    const { list } = shared.getSnapshot();
    expect(list?.threads.map(({ id, entries }) => [String(id), entries]).sort()).toEqual([
      ["t1", 3],
      ["t2", 1],
    ]);
    stop();
  });

  test("its chats of another program are known as that one's, where the server runs any", async () => {
    const { client, answers, settle } = connection();
    Object.assign(client, { harnesses: [{ id: "omp" }, { id: "pi" }] });
    const asked: unknown[] = [];
    const list = client.port as unknown as () => { list: () => Promise<unknown> };
    Object.assign(client, {
      port: () => ({
        list: (args: unknown) => {
          asked.push(args);
          return list().list();
        },
      }),
    });
    const stop = sharedListOf(client).subscribe(() => undefined);
    await settle();
    answers[0]?.({
      threads: [],
      chats: [
        { threadId: "thread-pi", title: "A", harness: "pi" },
        { threadId: "thread-omp", title: "B" },
      ],
    });
    await settle();
    expect(asked).toEqual([{ closed: "recent", harnesses: true }]);
    expect([harnessOf("thread-pi"), harnessOf("thread-omp")]).toEqual(["pi", undefined]);
    stop();
  });

  test("a change that brings the thread moves the list in place, with no read; one it cannot place reads it", async () => {
    const answers: ((list: unknown) => void)[] = [];
    let changed: (payload: unknown) => void = () => undefined;
    const client = {
      harnesses: [],
      port: () => ({ list: () => new Promise((resolve) => answers.push(resolve)) }),
      subscribe: () =>
        Promise.resolve({
          onEvent: (listener: (payload: unknown) => void) => {
            changed = listener;
            return () => undefined;
          },
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
      hasCapability: () => false,
      onConnectionState: () => () => undefined,
    } as unknown as AppClient;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const shared = sharedListOf(client);
    const stop = shared.subscribe(() => undefined);
    await settle();
    answers[0]?.({
      threads: [summary({ id: "old", updatedAt: 5 })],
      mainChat: null,
      chats: [{ threadId: "chat-a", title: "A" }],
    });
    await settle();
    changed({ id: "new", at: 9, summary: summary({ id: "new", updatedAt: 9 }) });
    expect(answers).toHaveLength(1);
    expect(shared.getSnapshot().list?.threads.map((thread) => thread.id)).toEqual(["new", "old"]);
    // A thread of a chat the list does not name yet: the list (with that chat's name) is read.
    changed({ id: "other", at: 10, summary: summary({ id: "other", owner: "chat-b" as never }) });
    expect(answers).toHaveLength(2);
    stop();
  });

  test("the page starts with the recent list; a view that shows closed threads reads every thread, once, and keeps it", async () => {
    const asked: unknown[] = [];
    const answers: ((list: unknown) => void)[] = [];
    const client = {
      harnesses: [],
      port: () => ({
        list: (args: unknown) => {
          asked.push(structuredClone(args));
          return new Promise((resolve) => answers.push(resolve));
        },
      }),
      subscribe: () =>
        Promise.resolve({
          onEvent: () => () => undefined,
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
      hasCapability: () => false,
      onConnectionState: () => () => undefined,
    } as unknown as AppClient;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const shared = sharedListOf(client);
    const stop = shared.subscribe(() => undefined);
    await settle();
    answers[0]?.({ threads: [], mainChat: null, left: [{ owner: "chat-a", ids: ["old"] }] });
    await settle();
    shared.needAll();
    shared.needAll();
    answers[1]?.({ threads: [summary({ id: "old", state: "closed" })], mainChat: null });
    await settle();
    expect(asked).toEqual([{ closed: "recent" }, {}]);
    expect(shared.getSnapshot().list?.left).toBeUndefined();
    stop();
  });
});

describe("the list this device keeps", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** What the next page starts from: one whose server has not answered yet. */
  function sharedListKept(): WorkThreadList | null {
    const shared = sharedListOf(page(true).client);
    shared.subscribe(() => undefined)();
    return shared.getSnapshot().list;
  }
  /** A page on a server that sends what changed since a stamp; `far`: a link whose first answers are waited for. */
  function page(far: boolean, can: readonly string[] = ["host.threads-since"]) {
    const asked: unknown[] = [];
    const answers: ((list: unknown) => void)[] = [];
    let outage: () => void = () => undefined;
    const client = {
      harnesses: [],
      hasCapability: (key: string) => can.includes(key),
      welcomeMs: far ? 1_200 : 40,
      quietMs: () => 5_000,
      callsWaiting: 0,
      port: () => ({
        list: (args: unknown) => {
          asked.push(structuredClone(args));
          return new Promise((resolve) => answers.push(resolve));
        },
      }),
      subscribe: () =>
        Promise.resolve({ onEvent: () => () => undefined, unsubscribe: () => Promise.resolve() }),
      onOutage: (listener: () => void) => {
        outage = listener;
        return () => undefined;
      },
      onConnectionState: () => () => undefined,
    } as unknown as AppClient;
    return { client, asked, answers, linkBack: () => outage() };
  }
  const ids = (list: WorkThreadList | null) => list?.threads.map((thread) => thread.id as string);

  test("a link that comes back reads what changed since, and each thread takes its place", async () => {
    const { client, asked, answers, linkBack } = page(false);
    const shared = sharedListOf(client);
    const stop = shared.subscribe(() => undefined);
    answers[0]?.({
      threads: [summary({ id: "b", updatedAt: 5 }), summary({ id: "a", updatedAt: 3 })],
      mainChat: null,
      chats: [{ threadId: "chat-a", title: "Old name" }],
      briefing: null,
      left: [{ owner: "chat-a", ids: ["gone"] }],
      stamp: "run1:4",
    });
    await settle();
    linkBack();
    await settle();
    expect(asked).toEqual([
      { closed: "recent", since: "" },
      { closed: "recent", since: "run1:4" },
    ]);
    answers[1]?.({
      threads: [summary({ id: "a", updatedAt: 9 }), summary({ id: "gone", updatedAt: 7 })],
      mainChat: "chat-a",
      chats: [{ threadId: "chat-a", title: "New name" }],
      stamp: "run1:6",
      since: "found",
    });
    await settle();
    const { list } = shared.getSnapshot();
    expect(ids(list)).toEqual(["a", "gone", "b"]);
    expect(list).toMatchObject({
      mainChat: "chat-a",
      chats: [{ threadId: "chat-a", title: "New name" }],
      briefing: null,
      left: [{ owner: "chat-a", ids: [] }],
      stamp: "run1:6",
    });
    // The marker is the answer's, not the list's: the next one asks from this stamp.
    expect(list !== null && "since" in list).toBe(false);
    stop();
  });

  test("shows at once on the next start, and on a far link waits with its read for the chat's own", async () => {
    vi.useFakeTimers();
    try {
      const first = page(false);
      const before = sharedListOf(first.client);
      const stopFirst = before.subscribe(() => undefined);
      first.answers[0]?.({
        threads: [summary({ id: "kept" })],
        mainChat: null,
        left: [],
        stamp: "run1:1",
      });
      await vi.advanceTimersByTimeAsync(10_000);
      stopFirst();

      const next = page(true);
      const shared = sharedListOf(next.client);
      const stop = shared.subscribe(() => undefined);
      expect(ids(shared.getSnapshot().list)).toEqual(["kept"]);
      expect(next.asked).toEqual([]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(next.asked).toEqual([{ closed: "recent", since: "run1:1" }]);
      stop();

      // A near link reads at once: nobody waits for it, and nothing waits behind it.
      const near = page(false);
      const stopNear = sharedListOf(near.client).subscribe(() => undefined);
      expect(near.asked).toEqual([{ closed: "recent", since: "run1:1" }]);
      stopNear();
    } finally {
      vi.useRealTimers();
    }
  });

  test("is there before anything follows it, and is read whole once for the names it lacks", async () => {
    vi.useFakeTimers();
    try {
      const old = { threads: [], mainChat: null, left: [{ owner: null, ids: ["old"] }] };
      const before = page(false);
      const stopBefore = sharedListOf(before.client).subscribe(() => undefined);
      before.answers[0]?.({ ...old, stamp: "run1:1" });
      await vi.advanceTimersByTimeAsync(10_000);
      stopBefore();

      const can = ["host.threads-since", "host.thread-names"];
      const next = page(false, can);
      const shared = sharedListOf(next.client);
      expect(shared.getSnapshot().list?.left).toEqual(old.left as never);
      const stop = shared.subscribe(() => undefined);
      expect(next.asked).toEqual([{ closed: "recent", names: true, since: "" }]);
      next.answers[0]?.({ ...old, names: { old: "An old one" }, stamp: "run1:1" });
      await vi.advanceTimersByTimeAsync(10_000);
      next.linkBack();
      await vi.advanceTimersByTimeAsync(0);
      expect(next.asked[1]).toEqual({ closed: "recent", names: true, since: "run1:1" });
      next.answers[1]?.({ threads: [], mainChat: null, stamp: "run1:1", since: "found" });
      await vi.advanceTimersByTimeAsync(10_000);
      stop();
      expect(sharedListOf(page(true).client).getSnapshot().list?.names).toEqual({
        old: "An old one",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("is read as the link of a page just begun turns out to be near", async () => {
    vi.useFakeTimers();
    try {
      keepLastSeenIn({
        getItem: () =>
          JSON.stringify({ threads: [], mainChat: null, chats: [], briefing: null, stamp: "s:1" }),
        setItem: () => undefined,
        removeItem: () => undefined,
      });
      const { client, asked } = page(false);
      let welcomed: (event: { state: string }) => void = () => undefined;
      Object.assign(client, {
        welcomeMs: undefined,
        onConnectionState: (listener: typeof welcomed) => {
          welcomed = listener;
          return () => undefined;
        },
      });
      const stop = sharedListOf(client).subscribe(() => undefined);
      expect(asked).toEqual([]);
      Object.assign(client, { welcomeMs: 40 });
      welcomed({ state: "open" });
      expect(asked).toEqual([{ closed: "recent", since: "s:1" }]);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(asked.length).toBe(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  test("a page that goes keeps what it holds, however short ago it changed", async () => {
    const going = new Set<() => void>();
    vi.stubGlobal("window", {
      addEventListener: (_: string, run: () => void) => going.add(run),
      removeEventListener: (_: string, run: () => void) => going.delete(run),
    });
    try {
      const { client, answers, linkBack } = page(false);
      const stop = sharedListOf(client).subscribe(() => undefined);
      const list = (...some: string[]) => ({
        threads: some.map((id) => summary({ id })),
        mainChat: null,
        left: [],
        stamp: "s:1",
      });
      answers[0]?.(list("one"));
      await settle();
      await settle();
      linkBack();
      await settle();
      answers[1]?.(list("one", "just opened"));
      await settle();
      expect(ids(sharedListKept())).toEqual(["one"]);
      for (const run of going) run();
      expect(ids(sharedListKept())).toEqual(["one", "just opened"]);
      stop();
      // The lists read here keep themselves a moment later: not in the next test's device.
      await settle();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("is kept as soon as it is read, and also once a view has asked for every thread", async () => {
    vi.useFakeTimers();
    try {
      const first = page(false);
      const shared = sharedListOf(first.client);
      const stop = shared.subscribe(() => undefined);
      first.answers[0]?.({
        threads: [summary({ id: "one" })],
        mainChat: null,
        left: [],
        stamp: "s:1",
      });
      await vi.advanceTimersByTimeAsync(1);
      const kept = () => ids(sharedListKept());
      expect(kept()).toEqual(["one"]);
      shared.needAll();
      first.answers[1]?.({
        threads: [summary({ id: "two" }), summary({ id: "one" })],
        mainChat: null,
        stamp: "s:2",
      });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(kept()).toEqual(["two", "one"]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  test("shows what the person changed of a thread at the press, and as it was again when the server refuses it", async () => {
    vi.useFakeTimers();
    try {
      const { client, answers } = page(false);
      const shared = sharedListOf(client);
      const stop = shared.subscribe(() => undefined);
      answers[0]?.({
        threads: [summary({ id: "a", pinnedAt: 7 }), summary({ id: "b" })],
        mainChat: null,
        stamp: "s:1",
      });
      await vi.advanceTimersByTimeAsync(0);
      const shown = (id: string) => shared.getSnapshot().list?.threads.find((one) => one.id === id);
      const edits = editsOnTheWay(client);
      let refuse = (): void => undefined;
      const closing = edits.press("b" as WorkThreadId, { state: "closed" }, async () => undefined);
      const unpinning = edits.press(
        "a" as WorkThreadId,
        { pinnedAt: null },
        () => new Promise((_, reject) => (refuse = () => reject(new Error("no")))),
      );
      expect(shown("b")?.state).toBe("closed");
      expect(shown("a")).not.toHaveProperty("pinnedAt");
      await closing;
      // Answered: it holds until the server's own word of it is in the list.
      expect(shown("b")?.state).toBe("closed");
      refuse();
      await expect(unpinning).rejects.toThrow("no");
      expect(shown("a")?.pinnedAt).toBe(7);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  test("of every thread, a start's list names the old closed ones by id and title, but one beside an open one whole", () => {
    const closed = Array.from({ length: 62 }, (_, place) =>
      summary({
        id: `closed-${place}`,
        state: "closed",
        owner: (place === 60 ? null : "chat-a") as never,
      }),
    );
    const list: WorkThreadList = {
      threads: [
        summary({ id: "open", parent: "parent" as never }),
        ...closed,
        summary({ id: "parent", state: "closed" }),
        summary({ id: "sub", state: "closed", parent: "open" as never }),
      ],
      mainChat: null,
    };
    const start = startList(list);
    expect(ids(start)).toEqual([
      "open",
      ...closed.slice(0, 60).map((thread) => thread.id as string),
      "parent",
      "sub",
    ]);
    expect(start.left).toEqual([
      { owner: null, ids: ["closed-60"] },
      { owner: "chat-a", ids: ["closed-61"] },
    ]);
    expect(Object.keys(start.names ?? {})).toEqual(["closed-60", "closed-61"]);
    // One that is a start's list already stays as it is.
    expect(startList(start)).toBe(start);
  });

  test("a view that wants every thread is not given what changed since a list of some", async () => {
    const { client, asked, answers } = page(false);
    const shared = sharedListOf(client);
    const stop = shared.subscribe(() => undefined);
    answers[0]?.({ threads: [], mainChat: null, left: [], stamp: "run1:4" });
    await settle();
    shared.needAll();
    answers[1]?.({ threads: [summary({ id: "old" })], mainChat: null, stamp: "run1:4" });
    await settle();
    expect(asked.slice(1)).toEqual([{ since: "" }]);
    stop();
  });
});

describe("a chat's open threads read ahead", () => {
  const entry = (id: string) => ({ id, type: "message", text: id, at: 1, by: { kind: "person" } });
  const read = (id: string, entries: string[]) => ({
    summary: summary({ id, owner: "chat-a" as never, entries: entries.length }),
    entries: entries.map(entry),
  });
  /** A link with nothing on its way, to a server that knows none of the newer ways. */
  const freeLink = { callsWaiting: 0, quietMs: () => 0, hasCapability: (_key: string) => false };

  test("a change's entry is appended to the thread shown; a gap is read again", () => {
    const shown = read("t", ["e1"]) as never;
    const next = afterChange(shown, {
      id: "t" as never,
      summary: summary({ id: "t", entries: 2 }),
      entry: entry("e2") as never,
    });
    expect(next?.entries.map((each) => each.id)).toEqual(["e1", "e2"]);
    expect(
      afterChange(shown, {
        id: "t" as never,
        summary: summary({ id: "t", entries: 3 }),
        entry: entry("e3") as never,
      }),
    ).toBeNull();
    expect(
      afterChange(shown, { id: "t" as never, summary: summary({ id: "t", entries: 2 }) }),
    ).toBeNull();
  });

  test("what comes while the person's words are still being read stays", async () => {
    let quoted: (of: unknown) => void = () => undefined;
    const client = {
      hasCapability: (key: string) => key === "host.quotes",
      onOutage: () => () => undefined,
      port: () => ({
        read: async () => read("t", ["e1"]),
        quotes: () => new Promise((resolve) => (quoted = resolve)),
      }),
    } as unknown as AppClient;
    const reading = readThread(client, "t" as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    keepThreadRead(client, "t" as never, read("t", ["e1", "e2"]) as never);
    quoted({ threads: {} });
    expect((await reading).entries.map((each) => each.id)).toEqual(["e1", "e2"]);
  });

  test("a thread opened here, whatever chat it is of, is there on the next start, before the link is up", async () => {
    vi.useFakeTimers();
    try {
      const device = new Map<string, readonly ReturnType<typeof read>[]>();
      setThreadKeep({
        load: async (owner) => (device.get(owner) ?? []) as never,
        save: (owner, reads) => void device.set(owner, structuredClone(reads) as never),
      });
      const page = () => ({ onOutage: () => () => undefined }) as unknown as AppClient;
      const open = async (client: AppClient, id: string) => {
        keepThreadRead(client, id as never, read(id, ["e1"]) as never);
        keepOpenedThread(client, id as never);
        await vi.advanceTimersByTimeAsync(2_000);
      };
      await open(page(), "elsewhere");
      const next = page();
      await loadKeptThreads(next);
      expect(keptThreadRead(next, "elsewhere" as never)?.entries).toHaveLength(1);
      // Not known to be current: it shows, and is read again.
      expect(freshThreadRead(next, "elsewhere" as never)).toBe(false);
      // Those opened before stay when another is opened.
      await open(next, "another");
      const last = page();
      await loadKeptThreads(last);
      expect(
        ["elsewhere", "another"].map((id) => keptThreadRead(last, id as never) !== null),
      ).toEqual([true, true]);
    } finally {
      setThreadKeep(null);
      vi.useRealTimers();
    }
  });

  test("sends what the device kept as `have`, keeps what comes, marks them current, and applies their changes", async () => {
    const asked: unknown[] = [];
    let changed: (payload: unknown) => void = () => undefined;
    const client = {
      ...freeLink,
      port: () => ({
        readOpen: (args: unknown) => {
          asked.push(structuredClone(args));
          return Promise.resolve({ threads: [read("grown", ["e1", "e2"])] });
        },
      }),
      subscribe: () =>
        Promise.resolve({
          onEvent: (listener: (payload: unknown) => void) => {
            changed = listener;
            return () => undefined;
          },
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
    } as unknown as AppClient;
    const saved: unknown[][] = [];
    setThreadKeep({
      load: async () => [read("kept", ["e1"]), read("grown", ["e1"])] as never,
      save: (_owner, reads) => saved.push([...reads]),
    });
    await preloadOpenThreads(client, "chat-a" as never);
    expect(asked).toEqual([{ owner: "chat-a", have: { kept: 1, grown: 1 } }]);
    expect(keptThreadRead(client, "grown" as never)?.entries).toHaveLength(2);
    expect(freshThreadRead(client, "kept" as never)).toBe(true);
    expect(freshThreadRead(client, "grown" as never)).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 0));
    changed({
      id: "kept",
      at: 2,
      summary: summary({ id: "kept", owner: "chat-a" as never, entries: 2 }),
      entry: entry("e2"),
    });
    expect(keptThreadRead(client, "kept" as never)?.entries.map((each) => each.id)).toEqual([
      "e1",
      "e2",
    ]);
    expect(freshThreadRead(client, "kept" as never)).toBe(true);
    // A change it cannot place (an entry missed): no longer current, so its next opening reads it.
    changed({
      id: "kept",
      at: 3,
      summary: summary({ id: "kept", owner: "chat-a" as never, entries: 4 }),
    });
    expect(freshThreadRead(client, "kept" as never)).toBe(false);
    expect(saved.length).toBeGreaterThan(0);
    setThreadKeep(null);
  });

  test("changes that come together are written for the next start once", async () => {
    let changed: (payload: unknown) => void = () => undefined;
    const client = {
      ...freeLink,
      port: () => ({ readOpen: () => Promise.resolve({ threads: [read("busy", ["e1"])] }) }),
      subscribe: () =>
        Promise.resolve({
          onEvent: (listener: (payload: unknown) => void) => {
            changed = listener;
            return () => undefined;
          },
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
    } as unknown as AppClient;
    const saved: string[][] = [];
    setThreadKeep({
      load: async () => [],
      save: (_owner, [busy]) =>
        void saved.push(busy?.entries.map((each) => each.id as string) ?? []),
    });
    vi.useFakeTimers();
    try {
      await preloadOpenThreads(client, "chat-a" as never);
      await vi.advanceTimersByTimeAsync(0);
      saved.length = 0;
      const add = (at: number) =>
        changed({
          id: "busy",
          at,
          summary: summary({ id: "busy", owner: "chat-a" as never, entries: at }),
          entry: entry(`e${at}`),
        });
      for (const at of [2, 3, 4]) add(at);
      expect(saved).toEqual([]);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(saved).toEqual([["e1", "e2", "e3", "e4"]]);
      add(5);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(saved.at(-1)).toHaveLength(5);
    } finally {
      vi.useRealTimers();
      setThreadKeep(null);
    }
  });

  test("the person's words under what chats posted come with the threads, and with what is added under them later", async () => {
    const said = (words: string) => [{ thread: "t0", entry: "e1", title: null, at: 1, words }];
    const server = { entries: ["e1"], quotes: { e1: said("Yes.") } as Record<string, unknown> };
    let changed: (payload: unknown) => void = () => undefined;
    const client = {
      ...freeLink,
      hasCapability: (key: string) => key === "host.quotes",
      port: () => ({
        readOpen: () => Promise.resolve({ threads: [read("sent", server.entries)] }),
        read: () => Promise.resolve(read("sent", server.entries)),
        quotes: () => Promise.resolve({ threads: { sent: structuredClone(server.quotes) } }),
      }),
      subscribe: () =>
        Promise.resolve({
          onEvent: (listener: (payload: unknown) => void) => {
            changed = listener;
            return () => undefined;
          },
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
    } as unknown as AppClient;
    setThreadKeep({ load: async () => [], save: () => undefined });
    await preloadOpenThreads(client, "chat-a" as never);
    const kept = () => keptThreadRead(client, "sent" as never);
    expect(kept()?.quotes).toEqual({ e1: said("Yes.") });

    // The server leaves out an entry with words under it: the thread is read, and opens with both.
    server.entries = ["e1", "e2"];
    server.quotes = { e1: said("Yes."), e2: said("On Friday.") };
    const summaryNow = summary({ id: "sent", owner: "chat-a" as never, entries: 2 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    changed({ id: "sent", at: 2, summary: summaryNow });
    await vi.waitFor(() => expect(freshThreadRead(client, "sent" as never)).toBe(true));
    expect(kept()?.entries).toHaveLength(2);
    expect(kept()?.quotes).toEqual(server.quotes);
    // Another change leaves them where they are.
    changed({ id: "sent", at: 3, summary: { ...summaryNow, entries: 3 }, entry: entry("e3") });
    expect(kept()?.quotes).toEqual(server.quotes);
    setThreadKeep(null);
  });

  test("only the entries it does not hold come, in small pieces; a thread is whole before it is kept", async () => {
    const asked: Record<string, unknown>[] = [];
    const six = ["e1", "e2", "e3", "e4", "e5", "e6"];
    const client = {
      ...freeLink,
      hasCapability: (key: string) => key === "host.thread-tails",
      port: () => ({
        readOpen: (args: { have: Record<string, number> }) => {
          asked.push(structuredClone(args));
          const from = args.have.long ?? 0;
          const { summary } = read("long", six);
          const entries = six.slice(from, from + 2).map((id) => entry(id));
          if (from + 2 < six.length)
            expect(keptThreadRead(client, "long" as never)?.entries).toHaveLength(2);
          return Promise.resolve({
            threads: [{ summary, entries, from }],
            ...(from + 2 < six.length ? { more: true } : {}),
          });
        },
        read: (args: Record<string, unknown>) => {
          asked.push(args);
          return Promise.resolve({ ...read("long", six), entries: [entry("e6")], from: 5 });
        },
      }),
      subscribe: () => new Promise(() => undefined),
      onOutage: () => () => undefined,
    } as unknown as AppClient;
    setThreadKeep({
      load: async () => [read("long", ["e1", "e2"])] as never,
      save: () => undefined,
    });
    await preloadOpenThreads(client, "chat-a" as never);
    expect(asked.map(({ have, tails }) => [have, tails])).toEqual([
      [{ long: 2 }, true],
      [{ long: 4 }, true],
    ]);
    const kept = keptThreadRead(client, "long" as never);
    expect(kept?.entries.map(({ id }) => id)).toEqual(six);

    keepThreadRead(
      client,
      "long" as never,
      { ...read("long", six), entries: kept?.entries.slice(0, 5) ?? [] } as never,
    );
    expect((await readThread(client, "long" as never)).entries.map(({ id }) => id)).toEqual(six);
    expect(asked.at(-1)).toEqual({ id: "long", have: 5 });
    // One opened here holds this page's own first entry until it is read whole once.
    keepThreadRead(
      client,
      "long" as never,
      {
        ...read("long", ["e1"]),
        entries: [{ ...entry("e1"), at: 77 }],
      } as never,
    );
    await readThread(client, "long" as never);
    expect(asked.at(-1)).toEqual({ id: "long" });
    setThreadKeep(null);
  });
});

describe("closed threads named only by id", () => {
  const list = {
    threads: [summary({ id: "open" }), summary({ id: "closed", state: "closed" })],
    mainChat: null,
    chats: [{ threadId: "chat-a", title: "A" }],
    left: [
      { owner: "chat-a", ids: ["old-1", "old-2"] },
      { owner: "chat-b", ids: ["old-3"] },
    ],
  } as WorkThreadList;

  test("count on their chat's Closed tab", () => {
    expect(tabName("Closed", list.threads, leftOf(list, "chat-a" as never))).toBe("Closed 3");
    expect(tabName("Open", list.threads, leftOf(list, "chat-a" as never))).toBe("Open 1");
    expect(leftOf(list)).toBe(3);
  });

  test("one that moves (reopened) is listed whole and named by id no more", () => {
    const moved = withChange(list, {
      id: "old-1" as never,
      summary: summary({ id: "old-1", updatedAt: 9 }),
    });
    expect(moved?.threads.map((thread) => thread.id)).toEqual(["old-1", "open", "closed"]);
    expect(moved?.left).toEqual([
      { owner: "chat-a", ids: ["old-2"] },
      { owner: "chat-b", ids: ["old-3"] },
    ]);
  });
});

describe("one chat's Workbench list (the lite view's questions)", () => {
  test("asks for that chat's threads, and a change to another chat's thread reads nothing; one moved away leaves it", async () => {
    const asked: unknown[] = [];
    const answers: ((list: unknown) => void)[] = [];
    let changed: (payload: unknown) => void = () => undefined;
    const client = {
      harnesses: [],
      port: () => ({
        list: (args: unknown) => {
          asked.push(structuredClone(args));
          return new Promise((resolve) => answers.push(resolve));
        },
      }),
      subscribe: () =>
        Promise.resolve({
          onEvent: (listener: (payload: unknown) => void) => {
            changed = listener;
            return () => undefined;
          },
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
      onConnectionState: () => () => undefined,
      hasCapability: () => false,
    } as unknown as AppClient;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const shared = sharedListOf(client, "chat-a" as never);
    expect(sharedListOf(client)).not.toBe(shared);
    const stop = shared.subscribe(() => undefined);
    await settle();
    expect(asked).toEqual([{ owner: "chat-a", closed: "recent" }]);
    answers[0]?.({
      threads: [summary({ id: "mine", updatedAt: 5 })],
      mainChat: null,
      chats: [{ threadId: "chat-a", title: "A" }],
    });
    await settle();
    changed({ id: "theirs", at: 9, summary: summary({ id: "theirs", owner: "chat-b" as never }) });
    expect(answers).toHaveLength(1);
    expect(shared.getSnapshot().list?.threads.map((thread) => thread.id)).toEqual(["mine"]);
    changed({ id: "mine", at: 10, summary: summary({ id: "mine", owner: "chat-b" as never }) });
    expect(answers).toHaveLength(1);
    expect(shared.getSnapshot().list?.threads).toEqual([]);
    stop();
  });
});

describe("a change heard by Workbench", () => {
  const list = {
    threads: [summary({ id: "b", updatedAt: 7 }), summary({ id: "a", updatedAt: 3 })],
    mainChat: null,
    chats: [{ threadId: "chat-a", title: "A" }],
  } as WorkThreadList;

  test("a thread's new summary takes its place, in the server's order: latest entry first", () => {
    const moved = withChange(list, {
      id: "a" as never,
      summary: summary({ id: "a", updatedAt: 8, unanswered: 1 }),
    });
    expect(moved?.threads.map((thread) => [thread.id, thread.unanswered])).toEqual([
      ["a", 1],
      ["b", 0],
    ]);
    expect(moved?.chats).toBe(list.chats);
  });

  test("the list is read again for the main chat, an older server's bare change, or a chat it does not name", () => {
    const c = "c" as never;
    expect(withChange(list, { id: null })).toBeNull();
    expect(withChange(list, { id: "a" as never })).toBeNull();
    expect(
      withChange(list, { id: c, summary: summary({ id: "c", owner: "chat-z" as never }) }),
    ).toBeNull();
    expect(
      withChange(list, { id: c, summary: summary({ id: "c", owner: null }) })?.threads,
    ).toHaveLength(3);
  });

  test("a thread being read takes a change that added no entry (read on a device) without reading it again", () => {
    const a = "a" as never;
    const shown = {
      summary: summary({ id: "a", entries: 2, heardAt: 5 }),
      entries: [{ id: "e1" }, { id: "e2" }] as never,
    };
    const seen = summary({ id: "a", entries: 2, heardAt: 5, seenAt: 6 });
    expect(afterChange(shown, { id: a, summary: seen })).toEqual({
      summary: seen,
      entries: shown.entries,
    });
    // An entry added, an older server, or nothing shown yet: read it.
    expect(afterChange(shown, { id: a, summary: summary({ id: "a", entries: 3 }) })).toBeNull();
    expect(afterChange(shown, { id: a })).toBeNull();
    expect(afterChange(null, { id: a, summary: seen })).toBeNull();
  });
});

describe("sub-threads in a list", () => {
  const parent = summary({ id: "p" });
  const a = summary({ id: "a", parent: "p" as never });
  const b = summary({ id: "b", parent: "p" as never, state: "closed" });
  const other = summary({ id: "o" });

  test("each sits right under its parent, in the list's order; the rest keep theirs", () => {
    expect(nested([a, other, parent, b]).map((row) => [row.thread.id, row.under])).toEqual([
      ["o", false],
      ["p", false],
      ["a", true],
      ["b", true],
    ]);
  });

  test("a sub-thread whose parent is not in the list (a closed parent on the Open tab) keeps its own place", () => {
    expect(nested([other, a]).map((row) => [row.thread.id, row.under])).toEqual([
      ["o", false],
      ["a", false],
    ]);
  });

  test("a parent counts its sub-threads, open or closed, in the whole list", () => {
    expect(subsOf([parent, a, b, other], "p")).toEqual({ total: 2, closed: 1 });
    expect(subsOf([parent, a, b, other], "o")).toEqual({ total: 0, closed: 0 });
  });
});

describe("a thread from the Workbench's message box", () => {
  test("a short one-line message is the title, with no text of its own", () => {
    expect(threadFromMessage("  When is the job app done?  ")).toEqual({
      title: "When is the job app done?",
      text: "",
    });
  });

  test("more lines: the first is the title, and the whole message is the text", () => {
    expect(threadFromMessage("Slow new chat\n\nIt takes 30 s to list.")).toEqual({
      title: "Slow new chat",
      text: "Slow new chat\n\nIt takes 30 s to list.",
    });
  });

  test("a long first line is cut at a word for the title, and kept whole in the text", () => {
    const long =
      "So when is everything done for the job app that I asked about yesterday, and what still waits on me";
    const thread = threadFromMessage(long);
    expect(thread?.title).toBe(
      "So when is everything done for the job app that I asked about yesterday, and…",
    );
    expect(thread?.title.length).toBeLessThanOrEqual(80);
    expect(thread?.text).toBe(long);
  });

  test("nothing but spaces opens nothing", () => {
    expect(threadFromMessage(" \n  ")).toBeNull();
  });

  test("a picture's marker stays out of the title and in the text; markers alone leave the naming to the pictures", () => {
    expect(threadFromMessage("[Image #1, 1x1] count_images here")).toEqual({
      title: "count_images here",
      text: "[Image #1, 1x1] count_images here",
    });
    expect(threadFromMessage("[Image #1, 1x1]\nSlow list")).toEqual({
      title: "Slow list",
      text: "[Image #1, 1x1]\nSlow list",
    });
    expect(threadFromMessage("[Image #1, 1x1] [Image #2] ")).toBeNull();
  });
});

describe("how long ago a thread moved", () => {
  const now = Date.UTC(2026, 10, 30, 12, 0);
  test("minutes, hours and days, then the day itself", () => {
    expect(sinceText(now - 20_000, now)).toBe("now");
    expect(sinceText(now - 5 * 60_000, now)).toBe("5m");
    expect(sinceText(now - 3 * 3_600_000, now)).toBe("3h");
    expect(sinceText(now - 2 * 86_400_000, now)).toBe("2d");
    expect(sinceText(now - 30 * 86_400_000, now)).toBe("Oct 31");
  });
});
