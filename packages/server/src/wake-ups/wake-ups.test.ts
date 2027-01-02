import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { splitAppNotice, ThreadId, WAKE_UPS_MAX, type WakeUpsResult } from "@omp-app/contracts";
import type { ToolCallAnswer } from "@omp-app/contracts/chat-host";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { WakeUpBook } from "./book";
import { createWakeUps } from "./runtime";
import { asItGoes } from "./words";

/** Thursday, 08:00 in Shanghai. */
const START = Date.parse("2026-12-31T00:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let appDataDir: string;
beforeEach(async () => {
  appDataDir = await mkdtemp(join(tmpdir(), "wake-ups-"));
});
afterEach(() => removeTree(appDataDir));

const file = () => join(appDataDir, "wake-ups.json");
const jobs = ThreadId.parse("01b0c3a0-0000-7000-8000-000000000001");
const other = ThreadId.parse("01b0c3a0-0000-7000-8000-000000000002");
const anAgentsJob = ThreadId.parse("01b0c3a0-0000-7000-8000-000000000003");
const DAILY = { days: [0, 1, 2, 3, 4, 5, 6], at: "09:00", zone: "Asia/Shanghai", on: true };
const PULL = { ...DAILY, id: "pull1", chat: jobs, text: "Pull the job boards." };

/** The wake-ups on their own file, with a clock set by hand and a queue in which a paused chat's notices wait. */
async function rig(clock = { now: START }) {
  const paused = new Set<ThreadId>();
  const chats = new Set([jobs, other, anAgentsJob]);
  const queue: { chat: ThreadId; text: string }[] = [];
  const told: { chat: ThreadId; text: string }[] = [];
  const failing: ((problem: string) => void)[] = [];
  /** The id each was told under. */
  const ids: string[] = [];
  const events: unknown[] = [];
  const problems: string[] = [];
  const cannot = { tell: false, open: false };
  /** What happens while the server looks for a chat's file. */
  const meanwhile: (() => unknown)[] = [];
  const wakeUps = createWakeUps({
    book: await WakeUpBook.open({ appDataDir }),
    known: async (chat) => {
      await meanwhile.shift()?.();
      return chats.has(chat);
    },
    titleOf: async (chat) => (chat === jobs ? "Internships" : null),
    isJob: (chat) => chat === anAgentsJob,
    tell: async (chat, text, { id, onFailed }) => {
      if (cannot.tell) throw new Error("the disk is full");
      ids.push(id);
      if (cannot.open) return onFailed("the chat could not be opened.");
      failing.push(onFailed);
      (paused.has(chat) ? queue : told).push({ chat, text });
    },
    waits: (chat, words) => queue.some((each) => each.chat === chat && each.text.includes(words)),
    takeBack: (chat, words) => {
      const at = queue.findIndex((each) => each.chat === chat && each.text.includes(words));
      if (at >= 0) queue.splice(at, 1);
    },
    counts: (connection) => connection === "their phone",
    publish: (_stream, payload) => events.push(payload),
    onProblem: (problem) => problems.push(problem),
    now: () => clock.now,
  });
  const { handlers } = wakeUps.registration;
  const ask = async <T>(method: string, args: unknown, connectionId = "their phone") =>
    (await (handlers[method] as (args: unknown, call: unknown) => unknown)(args, {
      connectionId,
    })) as T;
  return {
    ...wakeUps,
    clock,
    paused,
    chats,
    queue,
    told,
    failing,
    ids,
    events,
    problems,
    cannot,
    meanwhile,
    ask,
    set: (wakeUp: object) => ask<null>("set", wakeUp),
    list: async () => (await ask<WakeUpsResult>("list", {})).wakeUps,
    /** The clock goes on so long, and what has come by then rings. */
    after: async (ms: number) => {
      clock.now += ms;
      await wakeUps.look();
    },
    /** The paused chat goes on: it reads what waits for it. */
    goesOn: (chat: ThreadId) => {
      paused.delete(chat);
      told.push(
        ...queue.splice(0).map((each) => ({ ...each, text: asItGoes(each.text, clock.now) })),
      );
      wakeUps.queueChanged();
    },
    /** What the chat's `wake_up` tool says to this. */
    tool: async (request: object, chat = jobs, call = crypto.randomUUID() as string) => {
      const answer: ToolCallAnswer = await wakeUps.ofChat.agentCall(
        { threadId: chat, folder: null },
        request,
        call,
      );
      return `${answer.isError ? "refused: " : ""}${answer.content
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("")}`;
    },
  };
}

test("rings at its time as a clock in its zone shows it, once a day, and tells the chat who set it and for when", async () => {
  const { set, after, told, list, close } = await rig();
  await set(PULL);
  expect(await list()).toEqual([
    {
      ...PULL,
      by: "user",
      title: "Internships",
      next: START + HOUR,
      last: null,
      waits: false,
      problem: null,
    },
  ]);
  await after(59 * MINUTE);
  expect(told).toEqual([]);
  await after(MINUTE);
  await after(1);
  expect(told).toHaveLength(1);
  expect(splitAppNotice(told[0]?.text ?? "")).toEqual({
    source: "wake-up",
    text: "This chat's wake-up for Thu, Dec 31, 09:00, Asia/Shanghai (2026-12-31T01:00Z, id pull1). The user set it; the wake_up tool changes it.\n\n  Pull the job boards.",
  });
  expect(await list()).toMatchObject([{ last: START + HOUR, next: START + HOUR + DAY }]);
  await after(DAY - 2);
  expect(told).toHaveLength(1);
  await after(1);
  expect(told).toHaveLength(2);
  close();
});

test("only on its days, and at the same time of the clock when summer time begins", async () => {
  // Friday, March 12, 2027: New York's clocks go forward on the Sunday.
  const { set, after, told, close } = await rig({ now: Date.parse("2027-03-12T15:00:00Z") });
  await set({ ...PULL, days: [1, 6], zone: "America/New_York" });
  for (let hour = 0; hour < 5 * 24; hour += 1) await after(HOUR);
  expect(told.map(({ text }) => / \((\S+), id/.exec(text)?.[1])).toEqual([
    "2027-03-13T14:00Z",
    "2027-03-15T13:00Z",
  ]);
  close();
});

test("days without the app ring once at its start, for the last of them, and say how late", async () => {
  const before = await rig();
  await before.set(PULL);
  before.close();
  // Three days later, 10:30 in Shanghai.
  const { after, told, list, close } = await rig({ now: START + 3 * DAY + 2.5 * HOUR });
  await after(0);
  await after(0);
  expect(told).toHaveLength(1);
  expect(told[0]?.text).toContain("Sun, Jan 3, 09:00");
  const read = asItGoes(told[0]?.text ?? "", START + 3 * DAY + 2.5 * HOUR);
  expect(splitAppNotice(read)?.text).toEndWith(
    "\n\n  Pull the job boards.\n\nIt comes 1 h 30 min late; any that were due in between are left out.",
  );
  expect(await list()).toMatchObject([{ next: START + 4 * DAY + HOUR }]);
  close();
});

test("a server that ended before it kept that one rang has the next ring it under the same id, which the chat takes once", async () => {
  const first = await rig();
  await first.set(PULL);
  const before = await readFile(file(), "utf8");
  await first.after(HOUR);
  first.close();
  await writeFile(file(), before);
  const next = await rig({ now: START + HOUR + MINUTE });
  await next.after(0);
  expect(next.ids).toEqual(first.ids);
  await next.after(DAY);
  expect(new Set(next.ids).size).toBe(2);
  next.close();
});

test("a clock that was wrong for a while, ahead or behind, neither keeps one from ringing nor rings it twice", async () => {
  const { set, after, told, list, clock, close } = await rig({ now: START + 10 * DAY });
  await set(PULL);
  await after(-10 * DAY);
  expect(await list()).toMatchObject([{ next: START + HOUR }]);
  await after(HOUR);
  expect(told).toHaveLength(1);
  // Years behind, as after the loss of a battery, until the time is asked for on the net.
  clock.now -= 2_000 * DAY;
  await after(0);
  await after(HOUR);
  clock.now += 2_000 * DAY;
  await after(0);
  expect(told).toHaveLength(1);
  await after(DAY - HOUR);
  expect(told).toHaveLength(2);
  close();
});

test("a chat that is paused for days is told once, when it goes on", async () => {
  const { set, after, told, queue, paused, goesOn, list, events, close } = await rig();
  await set(PULL);
  paused.add(jobs);
  await after(HOUR);
  await after(DAY);
  await after(DAY);
  expect(queue).toHaveLength(1);
  expect(await list()).toMatchObject([{ waits: true, last: START + HOUR + 2 * DAY }]);
  const said = events.length;
  goesOn(jobs);
  expect(events).toHaveLength(said + 1);
  expect(told).toHaveLength(1);
  expect(told[0]?.text).toContain("It comes 2 days late");
  expect(await list()).toMatchObject([{ waits: false }]);
  await after(DAY);
  expect(told).toHaveLength(2);
  expect(told[1]?.text).not.toContain("late");
  close();
});

test("what is changed, switched off or taken away rings as it is then; a time gone by in between does not", async () => {
  const { set, ask, after, told, queue, paused, list, close } = await rig();
  await set(PULL);
  await set({ ...PULL, at: "10:00", text: "Later now." });
  expect(await list()).toHaveLength(1);
  await after(HOUR);
  expect(told).toEqual([]);
  await after(HOUR);
  expect(told.map(({ text }) => splitAppNotice(text)?.text.split("\n\n  ")[1])).toEqual([
    "Later now.",
  ]);

  await set({ ...PULL, on: false });
  expect(await list()).toMatchObject([{ on: false, next: null, last: START + 2 * HOUR }]);
  await after(2 * DAY);
  await set(PULL);
  await after(0);
  expect(told).toHaveLength(1);

  // What waits for a paused chat says what stands there now, and goes with it.
  paused.add(jobs);
  await after(DAY);
  expect(queue).toHaveLength(1);
  await set({ ...PULL, text: "Both boards." });
  await after(0);
  expect(queue).toEqual([
    expect.objectContaining({ text: expect.stringContaining("Both boards.") }),
  ]);
  expect(await list()).toMatchObject([{ waits: true, last: START + HOUR + 3 * DAY }]);
  await ask("remove", { id: "pull1" });
  await ask("remove", { id: "pull1" });
  expect(queue).toEqual([]);
  expect(await list()).toEqual([]);
  await after(3 * DAY);
  expect(told).toHaveLength(1);
  close();
});

test("set again as it is, after its answer was lost, it takes back nothing that rang meanwhile", async () => {
  const { set, after, queue, paused, tool, list, close } = await rig();
  await set(PULL);
  paused.add(jobs);
  await after(HOUR);
  await set({ ...PULL, days: DAILY.days.toReversed() });
  await tool({ op: "set", id: "pull1", at: "09:00" });
  expect(queue).toHaveLength(1);
  expect(await list()).toMatchObject([{ waits: true, last: START + HOUR }]);
  close();
});

test("one taken away, changed or moved with its chat just as it is due does not ring as it was", async () => {
  const { set, ask, after, told, meanwhile, chats, ofChat, list, close } = await rig();
  await set(PULL);
  await set({ ...PULL, id: "second2", text: "The second." });
  await set({ ...PULL, id: "third3", text: "The third." });
  // The person takes the first and the third away, and writes the second anew, while the first one's chat is looked for.
  meanwhile.push(async () => {
    await ask("remove", { id: "pull1" });
    await ask("remove", { id: "third3" });
    await set({ ...PULL, id: "second2", text: "Later now.", at: "10:00" });
  });
  await after(HOUR);
  expect(told).toEqual([]);
  await after(HOUR);
  expect(told.map(({ text }) => splitAppNotice(text)?.text.split("\n\n  ")[1])).toEqual([
    "Later now.",
  ]);
  meanwhile.push(() => {
    ofChat.moved(jobs, other);
    chats.delete(jobs);
  });
  await after(DAY);
  await after(MINUTE);
  expect(told.map(({ chat }) => chat)).toEqual([jobs, other]);
  expect(await list()).toMatchObject([{ chat: other, on: true, problem: null }]);
  close();
});

test("a chat that goes on under another id keeps its own; one that is gone switches them off, and says so", async () => {
  const { set, after, told, chats, ofChat, list, close } = await rig();
  await set(PULL);
  ofChat.moved(jobs, other);
  await after(HOUR);
  expect(told.map(({ chat }) => chat)).toEqual([other]);
  chats.delete(other);
  await after(DAY);
  expect(told).toHaveLength(1);
  expect(await list()).toMatchObject([
    { chat: other, on: false, next: null, problem: "The chat no longer exists." },
  ]);
  close();
});

test("as the person goes on with its chat in another one, what is due meanwhile rings once, in the one that has them then", async () => {
  const { set, after, look, told, hold, goOver, of, list, close } = await rig();
  await set(PULL);
  const letGo = hold(jobs);
  await after(HOUR);
  expect(told).toEqual([]);
  await goOver(jobs, other);
  letGo();
  await look();
  expect(told.map(({ chat }) => chat)).toEqual([other]);
  expect(splitAppNotice(told[0]?.text ?? "")?.text).toContain("09:00, Asia/Shanghai");
  const { chat: _, ...same } = PULL;
  expect(await list()).toMatchObject([{ ...same, chat: other, by: "user" }]);
  expect([of(jobs).length, of(other).length]).toEqual([0, 1]);

  // It came to nothing: the first chat has them still.
  const again = hold(other);
  await after(DAY);
  expect(told).toHaveLength(1);
  again();
  await look();
  expect(told.map(({ chat }) => chat)).toEqual([other, other]);
  close();
});

test("held just as it is due, it waits for the other chat too; on its way to the first already, it is not the other's as well", async () => {
  const { set, after, look, told, hold, goOver, meanwhile, failing, close } = await rig();
  await set(PULL);
  let letGo = (): void => undefined;
  meanwhile.push(() => {
    letGo = hold(jobs);
  });
  await after(HOUR);
  expect(told).toEqual([]);
  // Asked for while the first one is being told.
  letGo();
  const over = goOver(jobs, other);
  await over;
  await look();
  expect(told.map(({ chat }) => chat)).toEqual([jobs]);
  expect(failing).toHaveLength(1);
  await after(DAY);
  expect(told.map(({ chat }) => chat)).toEqual([jobs, other]);
  close();
});

test("one that cannot be handed over is tried again, and one that never reached its chat says why", async () => {
  const { set, after, told, cannot, problems, failing, list, close } = await rig();
  await set(PULL);
  cannot.tell = true;
  await after(HOUR);
  expect(problems).toEqual(["the disk is full"]);
  cannot.tell = false;
  await after(MINUTE);
  expect(told).toHaveLength(1);
  failing[0]?.("omp did not start.");
  await Bun.sleep(5);
  expect((await list())[0]?.problem).toBe(
    "Could not send the wake-up for Thu, Dec 31, 09:00 to the chat. omp did not start.",
  );
  // The next one does: that is over.
  await after(DAY);
  expect(await list()).toMatchObject([{ on: true, problem: null }]);
  // Known at once, before the notice is kept.
  cannot.open = true;
  await after(DAY);
  expect((await list())[0]?.problem).toContain("Could not send the wake-up");
  close();
});

test("a chat sets its own with the tool, changes only what it gives, and takes it away", async () => {
  const { tool, ask, list, after, told, close } = await rig();
  expect(await tool({ op: "list" })).toBe("This chat has no wake-ups.");
  const set = await tool({
    op: "set",
    at: "09:45",
    zone: "Asia/Shanghai",
    text: "Pull the job boards.",
  });
  const [{ id = "" } = {}] = await list();
  expect(set).toBe(
    `Set: this chat is woken every day at 09:45 (Asia/Shanghai), next Thu, Dec 31, 09:45, in 1 h 45 min. Its id is ${id}. The user sees it in this chat's menu, Wake-ups, and in Settings → App → Wake-ups.`,
  );
  await tool({ op: "set", id, days: ["fri", "mon", "fri"] });
  expect(await list()).toMatchObject([
    { by: "chat", at: "09:45", text: "Pull the job boards.", days: [5, 1] },
  ]);
  expect(await tool({ op: "list" })).toBe(
    `- ${id}: on Mondays, Fridays at 09:45 (Asia/Shanghai), next Fri, Jan 1, 09:45, set by this chat: Pull the job boards.`,
  );
  await after(DAY + 2 * HOUR);
  expect(told[0]?.text).toContain("This chat set it itself");
  expect(await tool({ op: "set", id, on: false })).toBe(
    `The wake-up ${id} (on Mondays, Fridays at 09:45 (Asia/Shanghai)) is off.`,
  );
  // It is the chat's own words that ring, also when the person moves it; and theirs when they write it anew.
  const [its] = await list();
  const { title: _t, by: _b, next: _n, last: _l, waits: _w, problem: _p, ...args } = its ?? {};
  await ask("set", { ...args, at: "10:00", on: true });
  expect(await list()).toMatchObject([{ at: "10:00", by: "chat" }]);
  await ask("set", { ...args, text: "Pull them all." });
  await tool({ op: "set", id, at: "11:00" });
  expect(await list()).toMatchObject([{ at: "11:00", by: "user", text: "Pull them all." }]);
  // Another chat's is none of its business.
  expect(await tool({ op: "remove", id }, other)).toBe(
    `This chat has no wake-up ${id} (any more).`,
  );
  expect(await tool({ op: "set", id, on: true }, other)).toStartWith("refused: ");
  expect(await list()).toHaveLength(1);
  expect(await tool({ op: "remove", id })).toStartWith("Removed: ");
  expect(await list()).toEqual([]);
  close();
});

test("the tool says what is missing or cannot be, and the same call again makes no second one", async () => {
  const { tool, list, close } = await rig();
  const whole = { op: "set", at: "09:00", zone: "Asia/Shanghai", text: "Look." };
  const { zone: _zone, ...noZone } = whole;
  expect(await tool(noZone)).toContain("The app does not know where the user is");
  expect(await tool({ ...whole, zone: "China" })).toContain("The time zone “China” does not exist");
  expect(await tool({ ...whole, at: "9:00" })).toContain("at: Enter the time in 24-hour format");
  expect(await tool({ ...whole, text: undefined })).toContain("text: say what this chat does then");
  expect(await tool({ op: "remove" })).toContain("id: name the one to remove");
  expect(await tool(whole, anAgentsJob)).toContain("on its page");
  expect(await list()).toEqual([]);

  await tool(whole, jobs, "asked twice");
  await tool(whole, jobs, "asked twice");
  expect(await list()).toHaveLength(1);
  for (let more = 1; more < WAKE_UPS_MAX; more += 1) await tool(whole);
  expect(await tool(whole)).toContain(`This chat already has ${WAKE_UPS_MAX} wake-ups`);
  expect(await tool(whole, other)).toStartWith("Set: ");
  close();
});

test("from the app only the person's own devices set one, for a chat there is", async () => {
  const { ask, list, close } = await rig();
  expect(ask("set", PULL, "a program")).rejects.toThrow();
  expect(ask("set", { ...PULL, zone: "Mars/Base" })).rejects.toThrow("does not exist");
  expect(ask("set", { ...PULL, chat: anAgentsJob })).rejects.toThrow("job of an agent");
  const gone = ThreadId.parse("01b0c3a0-0000-7000-8000-000000000009");
  await expect(ask("set", { ...PULL, chat: gone })).rejects.toThrow("The chat no longer exists.");
  expect(await list()).toEqual([]);
  close();
});

test("the file keeps them; one that cannot be read, or in no zone there is, takes none of the others along", async () => {
  const first = await rig();
  await first.set(PULL);
  await first.set({ ...PULL, id: "second2", chat: other });
  first.close();
  const kept = JSON.parse(await readFile(file(), "utf8")) as { wakeUps: object[] };
  kept.wakeUps.splice(
    1,
    0,
    { id: "half" },
    { ...kept.wakeUps[0], id: "nowhere", zone: "Mars/Base" },
  );
  await writeFile(file(), JSON.stringify(kept));
  const { list, after, told, close } = await rig();
  expect((await list()).map(({ id }) => id)).toEqual(["pull1", "second2"]);
  await after(HOUR);
  expect(told.map(({ chat }) => chat)).toEqual([jobs, other]);
  close();
});
