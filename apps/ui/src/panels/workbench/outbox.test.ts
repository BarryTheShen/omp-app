import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type ThreadId,
  type WorkThreadEntry,
  WorkThreadId,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { describe, expect, test, vi } from "vitest";
import { fakeKeeper } from "../../chat/fakeKeeper";
import { withFormBack } from "./keptForms";
import {
  entryOf,
  isStandIn,
  messagesOnTheWay,
  type NewThreadPost,
  Outbox,
  type Outgoing,
  threadOf,
  threadsOnTheWay,
} from "./outbox";

const chat = "chat-1" as ThreadId;
const post: NewThreadPost = {
  kind: "thread",
  chat,
  title: "The menu is slow",
  text: "The menu is slow\nPlease look.",
  images: [],
  box: `compose:${chat}`,
};
const REAL = WorkThreadId.parse("mxyq88kt2a3ris");

interface Asked {
  readonly method: "open" | "message";
  readonly args: Record<string, unknown>;
  readonly answer: (thread?: Partial<WorkThreadSummary>) => void;
  readonly fail: (failure: unknown) => void;
}

/** A server whose answers come when the test says so, and a device that keeps texts in memory. */
function setUp(
  kept = new Map<string, string>(),
  held: () => readonly WorkThreadEntry[] | null = () => null,
) {
  const asked: Asked[] = [];
  const ask = (method: Asked["method"]) => (args: Record<string, unknown>) =>
    new Promise((resolve, reject) => {
      asked.push({
        method,
        args,
        answer: (thread = {}) =>
          resolve({
            ...threadOf({ id: REAL, sendId: "", at: Date.now(), post }),
            id: REAL,
            ...thread,
          }),
        fail: reject,
      });
    });
  const client = {
    hasCapability: () => true,
    noteSend: () => undefined,
    noteTrace: () => undefined,
    port: () => ({ open: ask("open"), message: ask("message") }),
  } as unknown as AppClient;
  const on = { opened: vi.fn(), failed: vi.fn(), held };
  const outbox = new Outbox(client, on, () => fakeKeeper(kept));
  return { outbox, asked, kept, on };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("a thread sent from the New thread form", () => {
  const form: NewThreadPost = { ...post, formKind: "bug", text: "", box: `new:${chat}` };

  test("shows with its kind from the press on, and goes with the title and kind given", async () => {
    const { outbox, asked } = setUp();
    const sent = outbox.send(form);
    const [shown] = threadsOnTheWay(outbox.getSnapshot(), chat, []);
    expect(shown).toMatchObject({ title: form.title, kind: "bug" });
    await settle();
    expect(asked[0]?.args).toMatchObject({ title: form.title, kind: "bug", text: "" });
    expect(asked[0]?.args).not.toHaveProperty("fromMessage");
    asked[0]?.answer();
    await sent;
  });

  test("one that did not go is the kept form again, or below what was begun since", () => {
    const back = { title: "The menu is slow", kind: "bug", text: "On the phone." } as const;
    expect(JSON.parse(withFormBack("", back))).toEqual(back);
    const since = JSON.stringify({ title: "Another", kind: "new", text: "Its words" });
    expect(JSON.parse(withFormBack(since, back))).toEqual({
      title: "Another",
      kind: "new",
      text: "Its words\n\nThe menu is slow\n\nOn the phone.",
    });
  });
});

describe("a thread sent from the box", () => {
  test("is in the list from the press on, and leaves it to the server's own once that is there", async () => {
    const { outbox, asked } = setUp();
    const sent = outbox.send(post);
    const [going] = threadsOnTheWay(outbox.getSnapshot(), chat, []);
    expect(going).toMatchObject({ title: "The menu is slow", state: "open", owner: chat });
    expect(isStandIn(going?.id ?? "")).toBe(true);
    // Another chat's Workbench does not have it; every chat's list does.
    expect(threadsOnTheWay(outbox.getSnapshot(), "chat-2" as ThreadId, [])).toEqual([]);
    expect(threadsOnTheWay(outbox.getSnapshot(), null, [])).toHaveLength(1);
    // The server's word of the new thread comes before its answer: it shows once, not twice.
    const theirs = { ...(going as WorkThreadSummary), id: REAL };
    expect(threadsOnTheWay(outbox.getSnapshot(), chat, [theirs])).toEqual([]);
    // An older thread of the same name is another one.
    const older = { ...theirs, createdAt: Date.now() - 3_600_000 };
    expect(threadsOnTheWay(outbox.getSnapshot(), chat, [older])).toHaveLength(1);
    asked[0]?.answer();
    expect((await sent).id).toBe(REAL);
    expect(outbox.getSnapshot()).toEqual([]);
  });

  test("a new thread on its way names a chat as the server will, not by its link", () => {
    const { outbox } = setUp();
    const text =
      "Ask @[Home servers](omp-chat:01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0) first\nPlease.";
    void outbox.send({ ...post, text });
    const [going] = threadsOnTheWay(outbox.getSnapshot(), chat, []);
    expect(going?.last?.text).toBe("Ask @Home servers first\nPlease.");
  });

  test("opened meanwhile, it goes on under its real id, and what was written in it goes after it", async () => {
    const { outbox, asked, on } = setUp();
    const sent = outbox.send(post);
    const id = outbox.getSnapshot()[0]?.id as WorkThreadId;
    const reply = outbox.send({
      kind: "message",
      thread: id,
      text: "And the search",
      images: [],
      box: `reply:${id}`,
    });
    await settle();
    // The message waits for its thread.
    expect(asked.map(({ method }) => method)).toEqual(["open"]);
    expect(messagesOnTheWay(outbox.getSnapshot(), id, [])).toMatchObject([
      { type: "message", text: "And the search", by: { kind: "person" } },
    ]);
    asked[0]?.answer();
    await sent;
    expect(outbox.realId(id)).toBe(REAL);
    expect(on.opened.mock.calls[0]?.[1]).toMatchObject({ id: "e1", type: "created" });
    await settle();
    expect(asked[1]).toMatchObject({ method: "message", args: { id: REAL } });
    asked[1]?.answer();
    await reply;
    // Its page has not read the thread yet: it stays until then.
    outbox.holds(REAL, [{ id: "e1" } as WorkThreadEntry]);
    expect(outbox.getSnapshot()).toEqual([]);
  });

  test("its pictures show from the press on and in the server's entry, from here", async () => {
    const { outbox, asked, on } = setUp();
    // Two pictures of different sizes; two messages with the same words, one of each.
    const [small, large] = [btoa("small"), btoa("a larger one")];
    const picture = (data: string) => ({ data, mimeType: "image/png" as const });
    const sent = outbox.send({ ...post, images: [picture(small)] });
    const id = outbox.getSnapshot()[0]?.id as WorkThreadId;
    const shown = entryOf(outbox.getSnapshot()[0] as Outgoing);
    expect(shown.images).toHaveLength(1);
    expect(outbox.picturesOf(id, shown)).toEqual([picture(small)]);
    asked[0]?.answer();
    await sent;
    // The thread's first entry names its picture as the server does, and needs no reading.
    const first = on.opened.mock.calls[0]?.[1];
    expect(first.images).toEqual([{ name: "e1-1.png", mimeType: "image/png", bytes: 5 }]);
    expect(outbox.picturesOf(REAL, first)).toEqual([picture(small)]);
    for (const data of [small, large])
      void outbox.send({
        kind: "message",
        thread: REAL,
        text: "[Image #1]",
        images: [picture(data)],
        box: `reply:${REAL}`,
      });
    await settle();
    for (const one of asked.slice(1)) one.answer();
    await settle();
    const theirs = (entry: string, data: string) => ({
      id: entry,
      at: Date.now(),
      by: { kind: "person" } as const,
      type: "message" as const,
      text: "[Image #1]",
      images: [
        { name: `${entry}-1.png`, mimeType: "image/png" as const, bytes: atob(data).length },
      ],
    });
    expect(outbox.picturesOf(REAL, theirs("e2", small))).toEqual([picture(small)]);
    expect(outbox.picturesOf(REAL, theirs("e3", large))).toEqual([picture(large)]);
    // Another thread's, or one sent from another device, is read from the server.
    expect(outbox.picturesOf("other" as WorkThreadId, theirs("e2", small))).toBeUndefined();
    expect(outbox.picturesOf(REAL, theirs("e4", btoa("theirs")))).toBeUndefined();
  });

  test("one the server refuses goes off the list and is told to who sent it", async () => {
    const { outbox, asked, kept } = setUp();
    const sent = outbox.send(post);
    asked[0]?.fail(new AppFailure({ code: "invalid_args", message: "Too long", retryable: false }));
    await expect(sent).rejects.toThrow("Too long");
    expect(outbox.getSnapshot()).toEqual([]);
    await settle();
    expect(kept.size).toBe(0);
  });
});

describe("after a reload", () => {
  test("what was on its way shows again and goes on, under the id it was first sent with", async () => {
    const first = setUp();
    void first.outbox.send(post).catch(() => undefined);
    await settle();
    const again = setUp(new Map(first.kept));
    await again.outbox.resume();
    expect(threadsOnTheWay(again.outbox.getSnapshot(), chat, [])).toHaveLength(1);
    expect(again.asked[0]?.args.sendId).toBe(first.asked[0]?.args.sendId);
    again.asked[0]?.answer();
    await settle();
    expect(again.outbox.getSnapshot()).toEqual([]);
    expect(again.kept.size).toBe(0);
    expect(again.on.failed).not.toHaveBeenCalled();
  });

  test("a message written in a thread on its way is that thread's once it is there, also after a restart", async () => {
    const { outbox, asked, kept, on } = setUp();
    void outbox.send(post).catch(() => undefined);
    const [going] = outbox.getSnapshot();
    const thread = going?.id ?? REAL;
    void outbox
      .send({ kind: "message", thread, text: "And this", images: [], box: `reply:${thread}` })
      .catch(() => undefined);
    await settle();
    asked[0]?.answer();
    await settle();
    expect(on.opened).toHaveBeenCalledWith(expect.anything(), expect.anything(), thread);
    expect(messagesOnTheWay(outbox.getSnapshot(), REAL, [])).toHaveLength(1);
    const again = setUp(new Map(kept));
    await again.outbox.resume();
    await settle();
    expect(again.asked[0]).toMatchObject({ method: "message", args: { id: REAL } });
    again.asked[0]?.fail(
      new AppFailure({ code: "invalid_args", message: "Gone", retryable: false }),
    );
    await settle();
    expect(again.on.failed).toHaveBeenCalledWith(
      expect.objectContaining({ box: `reply:${REAL}`, text: "And this" }),
    );
  });

  test("one that does not go, or is a day old, gives its words back to its box", async () => {
    const first = setUp();
    void first.outbox.send(post).catch(() => undefined);
    await settle();
    const refused = setUp(new Map(first.kept));
    await refused.outbox.resume();
    refused.asked[0]?.fail(
      new AppFailure({ code: "invalid_args", message: "Gone", retryable: false }),
    );
    await settle();
    expect(refused.on.failed).toHaveBeenCalledWith(post);
    expect(refused.kept.size).toBe(0);

    const [key, raw] = [...first.kept][0] as [string, string];
    const old = (JSON.parse(raw) as Outgoing[]).map((each) => ({
      ...each,
      at: Date.now() - 25 * 3_600_000,
    }));
    const late = setUp(new Map([[key, JSON.stringify(old)]]));
    await late.outbox.resume();
    await settle();
    expect(late.asked).toEqual([]);
    expect(late.on.failed).toHaveBeenCalledWith(post);
  });
});

test("a message shows in its thread until the server's own entry is there", () => {
  const at = Date.now();
  const going: Outgoing = {
    id: WorkThreadId.parse("sending1"),
    sendId: "s",
    at,
    post: { kind: "message", thread: REAL, text: "ok", images: [], box: `reply:${REAL}` },
  };
  const entry = (more: Partial<WorkThreadEntry>): WorkThreadEntry =>
    ({
      id: "e4",
      at: at + 900,
      by: { kind: "person" },
      type: "message",
      text: "ok",
      ...more,
    }) as WorkThreadEntry;
  const shown = (entries: readonly WorkThreadEntry[]) =>
    messagesOnTheWay([going], REAL, entries).length;
  expect(shown([])).toBe(1);
  expect(shown([entry({})])).toBe(0);
  // The same word written an hour ago, or by the chat, is not this one.
  expect(shown([entry({ at: at - 3_600_000 })])).toBe(1);
  expect(shown([entry({ by: { kind: "app" } })])).toBe(1);
  expect(messagesOnTheWay([going], WorkThreadId.parse("mxother1"), [])).toEqual([]);
});

describe("messages that say the same, one right after the other", () => {
  const message = {
    kind: "message",
    thread: REAL,
    text: "ok",
    images: [],
    box: `reply:${REAL}`,
  } as const;
  const entry = (id: string, more: Partial<WorkThreadEntry> = {}): WorkThreadEntry =>
    ({
      id,
      at: Date.now(),
      by: { kind: "person" },
      type: "message",
      text: "ok",
      ...more,
    }) as WorkThreadEntry;
  const first = entry("e1", { text: "The menu is slow" });

  test("each stands there from its press on, once", async () => {
    let held = [first];
    const { outbox, asked } = setUp(new Map(), () => held);
    const shown = () => held.length + messagesOnTheWay(outbox.getSnapshot(), REAL, held).length;
    for (let count = 0; count < 3; count += 1) void outbox.send({ ...message });
    await settle();
    expect(shown()).toBe(4);
    held = [...held, entry("e2")];
    expect(shown()).toBe(4);
    asked[0]?.answer({ entries: 2 });
    await settle();
    expect(shown()).toBe(4);
    held = [...held, entry("e3")];
    asked[1]?.answer({ entries: 3 });
    await settle();
    expect(shown()).toBe(4);
  });

  test("one the server has, on a page that has not read it yet, stands there until it is read", async () => {
    let held = [first];
    const { outbox, asked } = setUp(new Map(), () => held);
    void outbox.send({ ...message });
    await settle();
    asked[0]?.answer({ entries: 3 });
    await settle();
    expect(messagesOnTheWay(outbox.getSnapshot(), REAL, held)).toHaveLength(1);
    held = [...held, entry("e2", { by: { kind: "app" } }), entry("e3")];
    outbox.holds(REAL, held);
    expect(outbox.getSnapshot()).toEqual([]);
  });
});
