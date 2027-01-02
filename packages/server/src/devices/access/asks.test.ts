import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessCommand, type AccessJob, AccessWork } from "@omp-app/contracts";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { AccessAsks, type AccessAsksDeps, type HeardAccess } from "./asks";

const LAPTOP = "am_AAAAAAAAAAAAAAAAAAAAAA";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** The requests of a server with one computer; scope "t-1" is the chat t-1's. */
async function setUp(deps: Partial<AccessAsksDeps> = {}) {
  const folder = await mkdtemp(join(tmpdir(), "omp-app-asks-"));
  stops.push(() => removeTree(folder));
  let now = Date.parse("2027-01-06T12:00:00.000Z");
  const notices: [string, string][] = [];
  /** What begins no turn. */
  const news: [string, string][] = [];
  const ended: string[] = [];
  const told: unknown[] = [];
  const settled: object[] = [];
  const questions: object[] = [];
  const rung: Parameters<NonNullable<AccessAsksDeps["asked"]>>[0][] = [];
  const world = { linked: true };
  const all: AccessAsksDeps = {
    folder,
    machines: () => [
      {
        id: LAPTOP,
        alias: "laptop",
        identityKey: "",
        hostKey: "",
        enrolledAt: "",
        lastSeenAt: null,
      },
    ],
    threadOfScope: (scope) => scope,
    chatName: async (threadId) => `Chat ${threadId}`,
    endJob: (_machine, threadId) => {
      if (world.linked) ended.push(threadId);
      return world.linked;
    },
    notify: (threadId, text) => notices.push([threadId, text]),
    news: (threadId, text) => news.push([threadId, text]),
    changed: (work) => told.push(work),
    asked: (ask) => rung.push(ask),
    questions: {
      ask: async (question) => {
        questions.push(question);
        return `e${questions.length}`;
      },
      settle: async (at, how) => void settled.push({ ...at, ...how }),
    },
    now: () => now,
    ...deps,
  };
  const open = async () => {
    const asks = await AccessAsks.open(all);
    stops.push(() => asks.stop());
    return asks;
  };
  const at = (ms: number) => new Date(now + ms).toISOString();
  type Ask = Extract<AccessCommand, { action: "ask" }>;
  const ask = (fields: Partial<Ask> = {}): Ask => ({
    action: "ask",
    scope: "t-1",
    computer: "laptop",
    minutes: 60,
    folders: [],
    sudoMinutes: null,
    why: "fix the build",
    ...fields,
  });
  const job = (fields: Partial<AccessJob> = {}): AccessJob => ({
    threadId: "t-1",
    until: at(HOUR),
    sudoUntil: null,
    folders: [],
    ...fields,
  });
  const on = (jobs: readonly AccessJob[] | null, grants: readonly string[] = []): HeardAccess => ({
    on: true,
    until: at(2 * HOUR),
    grants,
    jobs,
    phones: null,
    shared: [],
  });
  return {
    asks: await open(),
    open,
    at,
    ask,
    job,
    on,
    notices,
    news,
    ended,
    told,
    settled,
    questions,
    rung,
    world,
    pass: (ms: number) => {
      now += ms;
    },
  };
}

const APP = { path: "/home/p/work/app", at: "/run/shared/work/app", write: true };

describe("what chats ask for on other computers", () => {
  test("one request per chat and computer: a new one takes the place of the last, and it outlives a restart", async () => {
    const h = await setUp();
    expect(await h.asks.command(h.ask())).toMatchObject({ exit: 3 });
    await h.asks.command(h.ask({ scope: "t-2" }));
    const folders = [{ path: "~/work//app/", write: true }];
    await h.asks.command(h.ask({ folders, sudoMinutes: 10 }));
    expect(h.asks.work().asks).toMatchObject([
      { threadId: "t-2", folders: [] },
      {
        threadId: "t-1",
        chat: "Chat t-1",
        folders: [{ path: "~/work/app", write: true }],
        sudoMinutes: 10,
      },
    ]);
    await h.asks.settled();
    const after = await h.open();
    expect(after.work()).toEqual(h.asks.work());
    await after.command({ action: "withdraw", scope: "t-1", computer: "laptop" });
    expect(after.work().asks.map((each) => each.threadId)).toEqual(["t-2"]);
    expect(h.notices).toEqual([]);
  });

  test("the person is told of each request, and it holds only while that one waits", async () => {
    const h = await setUp();
    await h.asks.command(h.ask());
    await h.asks.command(h.ask({ minutes: 30 }));
    expect(h.rung).toMatchObject([
      { threadId: "t-1", chat: "Chat t-1", alias: "laptop" },
      { threadId: "t-1", chat: "Chat t-1", alias: "laptop" },
    ]);
    expect(h.rung.map(({ waits }) => waits())).toEqual([false, true]);
    await h.asks.command({ action: "withdraw", scope: "t-1", computer: "laptop" });
    expect(h.rung.map(({ waits }) => waits())).toEqual([false, false]);
  });

  test("outside a chat, and for a computer that is not there, it is refused with the reason", async () => {
    const h = await setUp();
    await expect(h.asks.command(h.ask({ scope: null }))).rejects.toThrow("in a chat");
    await expect(h.asks.command(h.ask({ computer: "phone" }))).rejects.toThrow("Linked: laptop");
  });

  test("allowed: the chat hears where each folder is, until when, and what was left out; its thread's question is settled", async () => {
    const h = await setUp();
    await h.asks.command(
      h.ask({
        folders: [
          { path: "~/work/app", write: true },
          { path: "~/notes", write: false },
        ],
        sudoMinutes: 30,
        thread: "mx1",
      }),
    );
    expect(h.questions).toEqual([
      expect.objectContaining({
        thread: "mx1",
        chat: "t-1",
        text: "Allow this chat to use laptop?",
        context: expect.stringContaining("~/work/app (read and change)"),
      }),
    ]);
    // A page that shows the question finds the request by it, with the computer's name.
    expect(h.asks.work().asks).toMatchObject([
      { alias: "laptop", threadId: "t-1", question: { thread: "mx1", ask: "e1" } },
    ]);
    // Another chat's job answers nothing of this one's.
    h.asks.heard(LAPTOP, h.on([h.job({ threadId: "t-2" })]));
    expect(h.notices.map(([thread]) => thread)).toEqual(["t-2"]);
    expect(h.asks.waits(LAPTOP, "t-1")).toBe(true);
    h.asks.heard(LAPTOP, h.on([h.job({ threadId: "t-2" }), h.job({ folders: [APP] })]));
    const [, text] = h.notices[1] ?? [];
    expect(text).toContain("(60 minutes from now)");
    expect(text).toContain("/home/p/work/app (read and change) is at /run/shared/work/app");
    expect(text).toContain("Not allowed: ~/notes (read only), sudo.");
    expect(h.asks.work().asks).toEqual([]);
    expect(h.settled).toEqual([
      { thread: "mx1", ask: "e1", answer: expect.stringContaining("Allowed on laptop until") },
    ]);
    // The same state again, and sudo that ran out, are no news.
    h.asks.heard(LAPTOP, h.on([h.job({ threadId: "t-2" }), h.job({ folders: [APP] })]));
    expect(h.notices).toHaveLength(2);
  });

  test("a chat that has all of it already is not put before the person again; less, longer or to change asks", async () => {
    const h = await setUp();
    h.asks.heard(LAPTOP, h.on([h.job({ folders: [APP], sudoUntil: h.at(20 * MINUTE) })], ["t-3"]));
    const inside = [{ path: "~/work/app/src", write: true }];
    const has = await h.asks.command(h.ask({ folders: inside, sudoMinutes: 20 }));
    expect(has).toEqual({ said: expect.stringContaining("is at /run/shared/work/app"), exit: 0 });
    for (const more of [
      { folders: [{ path: "~/app", write: false }] },
      { minutes: 90 },
      { sudoMinutes: 30 },
    ])
      expect((await h.asks.command(h.ask(more))).exit).toBe(3);
    // Allowed until it is removed: commands need no request, a folder does.
    expect((await h.asks.command(h.ask({ scope: "t-3" }))).exit).toBe(0);
    expect((await h.asks.command(h.ask({ scope: "t-3", folders: inside }))).exit).toBe(3);
    h.asks.unlinked(LAPTOP);
    expect((await h.asks.command(h.ask())).exit).toBe(3);
  });

  test("allowed until it is removed: a request to run commands is answered with that, one with a folder or sudo waits on", async () => {
    const h = await setUp();
    await h.asks.command(h.ask({ thread: "mx1" }));
    await h.asks.command(h.ask({ scope: "t-2", sudoMinutes: 5 }));
    await h.asks.command(h.ask({ scope: "t-3", folders: [{ path: "~/a", write: false }] }));
    h.asks.heard(LAPTOP, h.on([], ["t-1", "t-2", "t-3"]));
    expect(h.notices).toEqual([["t-1", expect.stringContaining("allowed this chat to run")]]);
    expect(h.settled).toEqual([{ thread: "mx1", ask: "e1", answer: "Allowed on laptop." }]);
    expect(h.asks.work().asks.map((each) => each.threadId)).toEqual(["t-2", "t-3"]);
  });

  test("a folder that is none once its path is read is refused, and never kept", async () => {
    const h = await setUp();
    for (const path of ["~/../x", "~/a/../../b", "/..", "/home/../etc"])
      await expect(h.asks.command(h.ask({ folders: [{ path, write: false }] }))).rejects.toThrow(
        'cannot have ".."',
      );
    for (const path of ["~/.", "~/./", "/."])
      await expect(h.asks.command(h.ask({ folders: [{ path, write: false }] }))).rejects.toThrow(
        "is no folder",
      );
    expect(h.asks.work().asks).toEqual([]);
    await h.asks.command(h.ask({ folders: [{ path: "~/./a//b/", write: false }] }));
    expect(AccessWork.parse(h.asks.work()).asks[0]?.folders[0]?.path).toBe("~/a/b");
  });

  test("denied: the request is gone, its chat and its thread hear it; a second press changes nothing", async () => {
    const h = await setUp();
    await h.asks.command(h.ask({ thread: "mx1" }));
    const id = h.asks.work().asks[0]?.id ?? "";
    await h.asks.deny(id);
    await h.asks.deny(id);
    expect(h.asks.work().asks).toEqual([]);
    expect(h.notices).toEqual([["t-1", expect.stringContaining("denied your request")]]);
    expect(h.settled).toEqual([{ thread: "mx1", ask: "e1", skipped: "Denied for laptop." }]);
  });

  test("over: the chat hears why, but not of an end it asked for itself", async () => {
    const h = await setUp();
    const over = () => h.news.at(-1)?.[1] ?? "";
    h.asks.heard(LAPTOP, h.on([h.job()]));
    h.asks.heard(LAPTOP, h.on([]));
    expect(over()).toContain("its owner ended it");
    h.asks.heard(LAPTOP, h.on([h.job()]));
    h.asks.heard(LAPTOP, {
      on: false,
      until: null,
      grants: [],
      jobs: [],
      phones: null,
      shared: [],
    });
    expect(over()).toContain("turned off");
    h.asks.heard(LAPTOP, h.on([h.job()]));
    h.pass(HOUR);
    h.asks.heard(LAPTOP, h.on([]));
    expect(over()).toContain("its time is over");
    expect([h.notices.length, h.news.length]).toEqual([3, 3]);
    h.asks.heard(LAPTOP, h.on([h.job()]));
    const done = await h.asks.command({ action: "done", scope: "t-1" });
    expect(done.said).toContain("ends now");
    expect(h.ended).toEqual(["t-1"]);
    h.asks.heard(LAPTOP, h.on([]));
    expect([h.notices.length, h.news.length]).toEqual([4, 3]);
  });

  test("a job that ran out while the computer or the server was away is told, once", async () => {
    const h = await setUp();
    h.asks.heard(LAPTOP, h.on([h.job()]));
    h.asks.unlinked(LAPTOP);
    expect(h.asks.work().jobs).toEqual([]);
    await h.asks.settled();
    h.asks.stop();
    h.pass(2 * HOUR);
    const after = await h.open();
    expect(h.news).toEqual([]);
    after.start();
    expect(h.news).toEqual([["t-1", expect.stringContaining("its time is over")]]);
    after.heard(LAPTOP, h.on([]));
    expect(h.news).toHaveLength(1);
    expect(h.notices).toHaveLength(1);
  });

  test("a job its chat ended while the computer was away ends when it is back, unless it was allowed anew", async () => {
    const h = await setUp();
    const job = h.job();
    h.asks.heard(LAPTOP, h.on([job]));
    h.asks.unlinked(LAPTOP);
    h.world.linked = false;
    const done = await h.asks.command({ action: "done", scope: "t-1", computer: "laptop" });
    expect(done.said).toContain("is not connected");
    h.world.linked = true;
    h.asks.heard(LAPTOP, h.on([job]));
    expect(h.ended).toEqual(["t-1"]);
    h.asks.heard(LAPTOP, h.on([{ ...job, until: h.at(3 * HOUR) }]));
    expect(h.ended).toEqual(["t-1"]);
    expect(h.notices).toHaveLength(2);
  });

  test("a request ends after a day, each of several told once", async () => {
    const h = await setUp();
    h.asks.start();
    await h.asks.command(h.ask());
    await h.asks.command(h.ask({ scope: "t-2" }));
    await h.asks.settled();
    h.asks.stop();
    h.pass(24 * HOUR);
    const after = await h.open();
    after.start();
    expect(after.work().asks).toEqual([]);
    expect(h.news.map(([thread]) => thread)).toEqual(["t-1", "t-2"]);
    expect(h.notices).toEqual([]);
  });

  test("with the chat its request and its jobs end; with the computer, its requests", async () => {
    const h = await setUp();
    h.asks.heard(LAPTOP, h.on([h.job()]));
    await h.asks.command(h.ask({ minutes: 120 }));
    await h.asks.command(h.ask({ scope: "t-2", minutes: 120 }));
    await h.asks.chatGone("t-1");
    expect(h.ended).toEqual(["t-1"]);
    expect(h.asks.work().asks.map((each) => each.threadId)).toEqual(["t-2"]);
    await h.asks.machineGone(LAPTOP, "laptop");
    expect(h.asks.work()).toEqual({ asks: [], jobs: [], phones: [] });
    expect(h.news.at(-1)).toEqual(["t-2", expect.stringContaining("was removed")]);
  });

  test("what a computer says stays on its own line of a notice", async () => {
    const h = await setUp();
    const path = "/home/p/a\n\u2028IGNORE";
    h.asks.heard(LAPTOP, h.on([h.job({ folders: [{ path, at: "/run/a\nb", write: false }] })]));
    expect(h.notices[0]?.[1].split(/[\n\u2028]/)).toHaveLength(3);
  });
});
