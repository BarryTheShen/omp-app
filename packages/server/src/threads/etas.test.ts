import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { splitAppNotice, ThreadId, type WorkThreadAuthor } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { answerThreadCall } from "./agent";
import { ETA_NOTICE_SOURCE, etaWords, readEta, ThreadEtas } from "./etas";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const CHAT = ThreadId.parse("chat-owner");
const BY: WorkThreadAuthor = { kind: "chat", threadId: CHAT, title: "a chat" };
const PERSON: WorkThreadAuthor = { kind: "person" };
const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 24, 3, 0);

describe("a time as an agent writes it", () => {
  test("so long from now, or a moment with its zone", () => {
    expect(readEta("+90m", NOW)).toBe(NOW + 90 * MINUTE);
    expect(readEta("2h", NOW)).toBe(NOW + 120 * MINUTE);
    expect(readEta("in 1 hour and 30 minutes", NOW)).toBe(NOW + 90 * MINUTE);
    expect(readEta("+3d", NOW)).toBe(NOW + 3 * 1440 * MINUTE);
    expect(readEta("2026-12-24T04:30Z", NOW)).toBe(NOW + 90 * MINUTE);
    expect(readEta("2026-12-24 12:30:20+08:00", NOW)).toBe(NOW + 90 * MINUTE);
    expect(readEta("None", NOW)).toBeNull();
  });

  test.each(["12:30", "2026-12-24T12:30", "tonight", "+5", "90 mice or so", ""])(
    "%p says no moment the person could be shown",
    (written) => {
      expect(() => readEta(written, NOW)).toThrow(/^eta: write "\+90m"/);
    },
  );

  test("not one that has passed, nor years away", () => {
    expect(() => readEta("2026-12-24T02:59Z", NOW)).toThrow("that time has passed");
    expect(() => readEta("+400d", NOW)).toThrow("at most a year");
  });

  test("is read back with how long it is", () => {
    expect(etaWords(NOW + 90 * MINUTE, NOW)).toBe("2026-12-24T04:30Z, in 1 h 30 min");
    expect(etaWords(NOW + 2 * 1440 * MINUTE + 60 * MINUTE, NOW)).toBe(
      "2026-12-26T04:00Z, in 2 d 1 h",
    );
  });
});

async function setUp() {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "etas-"));
  roots.push(root);
  const clock = { now: Date.now() };
  const store = await WorkThreadStore.open(root, { now: () => clock.now });
  const etas = await ThreadEtas.open(store, () => clock.now);
  const call = async (tool: string, params: unknown): Promise<string> => {
    const answer = await answerThreadCall(
      store,
      { threadId: CHAT, folder: null, title: "a chat" },
      { tool, agent: "main", params },
      { etas },
    );
    return answer.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
  };
  const { id } = await store.open({ title: "Mend it", kind: "bug", text: "x", owner: CHAT }, BY);
  return { root, store, clock, etas, call, id };
}

describe("a thread's time", () => {
  test("one later than promised keeps the first beside it; an earlier one, or a few minutes more, does not", async () => {
    const { etas, clock, id } = await setUp();
    const at = clock.now + 90 * MINUTE;
    await etas.set(id, at);
    await etas.set(id, at + 5 * MINUTE);
    expect(etas.all()).toEqual({ [id]: { at: at + 5 * MINUTE } });
    await etas.set(id, at + 60 * MINUTE);
    await etas.set(id, at + 120 * MINUTE);
    expect(etas.all()).toEqual({ [id]: { at: at + 120 * MINUTE, was: at + 5 * MINUTE } });
    await etas.set(id, at);
    expect(etas.all()).toEqual({ [id]: { at } });
    await etas.set(id, null);
    expect(etas.all()).toEqual({});
  });

  test("stays over a restart, goes as the thread closes, and each change is told", async () => {
    const { store, etas, clock, id } = await setUp();
    let changes = 0;
    etas.subscribe(() => {
      changes += 1;
    });
    const at = clock.now + 90 * MINUTE;
    await etas.set(id, at);
    expect((await ThreadEtas.open(store)).all()).toEqual({ [id]: { at } });
    await store.post(id, { type: "state", state: "closed" }, PERSON);
    expect(etas.all()).toEqual({});
    expect(changes).toBe(2);
    await expect(etas.set(id, at)).rejects.toThrow("is closed");
  });

  test("ten minutes after it passed the chat is asked where the thread stands, once a time", async () => {
    const { etas, clock, id } = await setUp();
    const told: { readonly to: string; readonly text: string }[] = [];
    const tell = async (to: string, text: string): Promise<void> => {
      told.push({ to, text });
    };
    await etas.set(id, clock.now + 90 * MINUTE);
    clock.now += 99 * MINUTE;
    await etas.tellLate(tell);
    expect(told).toEqual([]);
    clock.now += MINUTE;
    await etas.tellLate(tell);
    await etas.tellLate(tell);
    expect(told.map(({ to }) => to)).toEqual([CHAT]);
    const notice = splitAppNotice(told[0]?.text ?? "");
    expect(notice?.source).toBe(ETA_NOTICE_SOURCE);
    expect(notice?.text).toStartWith(`Thread ${id} "Mend it" was due at `);
    // A new time that passes as well is asked about again.
    await etas.set(id, clock.now + 30 * MINUTE);
    clock.now += 40 * MINUTE;
    await etas.tellLate(tell);
    expect(told).toHaveLength(2);
  });
});

test("a time given, or a thread closed, while the chat of another late one is told stands", async () => {
  const { store, etas, clock, id: first } = await setUp();
  const others = [];
  for (const title of ["Second", "Third"])
    others.push((await store.open({ title, kind: "task", text: "x", owner: CHAT }, BY)).id);
  const [second, third] = others as [typeof first, typeof first];
  for (const id of [first, second, third]) await etas.set(id, clock.now + MINUTE);
  clock.now += 30 * MINUTE;
  const next = clock.now + 60 * MINUTE;
  const told: string[] = [];
  await etas.tellLate(async (_chat, text) => {
    told.push(text);
    if (told.length > 1) return;
    await etas.set(second, next);
    await store.post(third, { type: "state", state: "closed" }, BY);
  });
  expect(told).toHaveLength(1);
  expect(etas.get(second)).toBe(next);
  expect(etas.get(third)).toBeNull();
});

describe("the chat's tools", () => {
  test("thread_open and thread_update give a time; one that cannot be read posts nothing", async () => {
    const { store, etas, call, id } = await setUp();
    expect(await call("thread_update", { id, text: "Found it.", eta: "+90m" })).toMatch(
      new RegExp(`^Posted e2 to thread ${id}\\. Thread ${id} is due .*Z, in 1 h 30 min\\.$`),
    );
    expect(etas.get(id)).not.toBeNull();
    expect(await call("thread_update", { id, text: "Later.", eta: "tonight" })).toStartWith(
      "eta: write",
    );
    expect(store.read(id)?.entries).toHaveLength(2);
    expect(await call("thread_update", { id, eta: "none" })).toStartWith(
      `Thread ${id} has no time now.`,
    );

    const opened = await call("thread_open", { title: "New", kind: "task", text: "y", eta: "+2h" });
    expect(opened).toMatch(/is due .*Z, in 2 h\.$/);
  });

  test("a thread of real work without a time is said to need one, until it has one or waits on the person", async () => {
    const { store, call, id } = await setUp();
    const needs = `Thread ${id} has no time yet`;
    expect(await call("thread_update", { id, text: "Found it." })).toContain(needs);
    expect(await call("thread_update", { id, text: "Half done.", eta: "+1h" })).not.toContain(
      needs,
    );
    await call("thread_update", { id, eta: "none" });
    const steps = (done: number) => ({ id, text: "Built.", progress: { done, total: 2 } });
    expect(await call("thread_update", steps(1))).toContain(needs);
    expect(await call("thread_update", steps(2))).not.toContain(needs);
    const { text: _none, ...alone } = steps(1);
    expect(await call("thread_update", alone)).toStartWith("progress: say in `text`");
    await call("thread_update", steps(1));
    const questions = [{ id: "go", question: "Approve?", options: [], multi: false }];
    await store.post(id, { type: "question", questions }, BY);
    expect(await call("thread_update", { id, text: "Waiting." })).not.toContain(needs);
    const quick = await call("thread_open", { title: "Which one?", kind: "question", text: "?" });
    expect(quick).not.toContain("has no time yet");
  });
});
