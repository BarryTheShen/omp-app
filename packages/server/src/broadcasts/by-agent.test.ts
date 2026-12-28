import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent, ThreadId } from "@omp-app/contracts";
import type { ToolCallAnswer } from "@omp-app/contracts/chat-host";
import { Quotes } from "../authority/quotes";
import { Seal } from "../authority/seal";
import { deviceKeyHash, newDeviceKey } from "../devices/store";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { WorkThreadStore } from "../threads/store";
import { BroadcastBook } from "./book";
import { answerAgentSends } from "./by-agent";
import { broadcastWords } from "./words";

/** Tuesday, 18:05 in Shanghai. */
const START = Date.parse("2026-12-29T10:05:00Z");
const HOUR = 3_600_000;

let appDataDir: string;
beforeEach(async () => {
  appDataDir = await mkdtemp(join(tmpdir(), "agent-sends-"));
});
afterEach(() => removeTree(appDataDir));

const key = newDeviceKey();
const phone = { id: "phone", keyHash: deviceKeyHash(key) };
const JOB = ThreadId.parse("job-1");
const CHAT = ThreadId.parse("chat-1");

const scout: Agent = {
  id: "scout",
  name: "Scout",
  about: "",
  brief: "",
  model: null,
  on: true,
  wakes: [],
  can: { tools: [], reads: [], writes: [], hosts: [] },
  sends: true,
  jobsADay: 20,
  dollarsAWeek: null,
  createdAt: 0,
  updatedAt: 0,
};

/** The agent's page and the persistent agents that may, as they are now, and what a chat sends with it. */
async function rig() {
  const clock = { now: START };
  const page: { agent: Agent } = { agent: scout };
  const allowed = new Set<ThreadId>();
  const seal = await Seal.open({ appDataDir, devices: () => [phone] });
  seal.signedIn("phone", key);
  const book = await BroadcastBook.open({ appDataDir, seal, now: () => clock.now });
  const quotes = await Quotes.open({
    store: await WorkThreadStore.open(appDataDir, { now: () => clock.now }),
    words: { holds: async () => false, inChat: async (chat) => book.saidIn(chat) },
    titleOf: async () => "Look around",
  });
  const noted: string[] = [];
  let told = 0;
  const { agentCall } = answerAgentSends({
    book,
    agentOf: (chat) => (chat === JOB ? page.agent : undefined),
    mayTellAll: (chat) => allowed.has(chat),
    titleOf: async (chat) => (chat === CHAT ? "The network" : null),
    quotes,
    sees: () => true,
    tellAtWork: () => {
      told += 1;
    },
    note: async (_chat, text) => {
      noted.push(text);
    },
    zone: "Asia/Shanghai",
    now: () => clock.now,
  });
  const send = (args: object, { chat = JOB, id = crypto.randomUUID() as string } = {}) =>
    agentCall({ threadId: chat, folder: null }, { to: "all", hours: 24, ...args }, id);
  return { book, clock, page, allowed, noted, send, toldAtWork: () => told };
}

const said = ({ content }: ToolCallAnswer): string =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("\n");

test("an agent the user allows it sends one in its own name, and its thread says so; not once that is taken away", async () => {
  const { book, page, noted, send, toldAtWork } = await rig();
  const sent = await send({ text: "The staging server is down.", to: "chats", hours: 48 });
  expect(sent.isError).toBeUndefined();
  expect(said(sent)).toStartWith("Sent to all chats, until Thu, Dec 31, 18:05 (Asia/Shanghai).");
  expect(book.list()).toMatchObject([
    {
      by: { kind: "agent", agent: "scout", name: "Scout" },
      to: { agents: false, chats: true },
      until: START + 48 * HOUR,
    },
  ]);
  const [kept] = book.counting();
  // It does not get its own.
  expect(kept?.from).toBe(JOB);
  expect(kept && broadcastWords(kept)).toStartWith(
    'The agent "Scout" sent this to all chats on Tue, Dec 29, 18:05 (Asia/Shanghai)',
  );
  expect(toldAtWork()).toBe(1);
  expect(noted).toEqual([
    "**Sent to all chats, until Thu, Dec 31, 18:05 (Asia/Shanghai):**\n\n> The staging server is down.",
  ]);

  // Its page says no, though the chat has the tool still.
  page.agent = { ...scout, sends: false };
  const refused = await send({ text: "It is up again." });
  expect(refused.isError).toBe(true);
  expect(said(refused)).toContain("does not allow you messages to all");
  expect(book.list()).toHaveLength(1);
});

test("a persistent agent sends one under its chat's name once the user allows it, with a day's number of its own", async () => {
  const { book, allowed, noted, send } = await rig();
  const refused = await send({ text: "The router restarts." }, { chat: CHAT });
  expect(refused.isError).toBe(true);
  expect(said(refused)).toContain("May message everyone");

  allowed.add(CHAT);
  for (const n of [1, 2, 3])
    expect((await send({ text: `Word ${n}.` }, { chat: CHAT })).isError).toBeUndefined();
  expect(said(await send({ text: "Word 4." }, { chat: CHAT }))).toContain(
    "You sent 3 messages to all",
  );
  expect((await send({ text: "From the job." })).isError).toBeUndefined();
  const [ofJob, mine] = book.list();
  expect(ofJob?.by.kind).toBe("agent");
  expect(mine?.by).toEqual({ kind: "chat", chat: CHAT, name: "The network" });
  const kept = book.counting()[2];
  expect(kept?.from).toBe(CHAT);
  expect(kept && broadcastWords(kept)).toStartWith('The agent "The network" sent this to all');
  // A chat has no thread of a job: only the agent's job said so in its own.
  expect(noted).toHaveLength(1);
});

test("three in 24 hours are the most; one that is asked again as the server was replaced is the same", async () => {
  const { book, clock, noted, send } = await rig();
  for (const n of [1, 2, 3]) {
    clock.now += HOUR;
    expect((await send({ text: `Word ${n}.` }, { id: `t${n}` })).isError).toBeUndefined();
  }
  expect(said(await send({ text: "Word 4." }))).toContain("You sent 3 messages to all");
  expect((await send({ text: "Word 3." }, { id: "t3" })).isError).toBeUndefined();
  expect([book.list().length, noted.length]).toEqual([3, 3]);
  // A day after the first one there is room again.
  clock.now = START + 25 * HOUR;
  expect((await send({ text: "Word 4." })).isError).toBeUndefined();
});

test("one without words, too long or that counts for more than a week goes to nobody, and says why", async () => {
  const { book, send } = await rig();
  for (const [args, why] of [
    [{ text: "  " }, "text: "],
    [{ text: "x".repeat(4_001) }, "text: "],
    [{ text: "For good.", hours: 24 * 8 }, "hours: "],
    [{ text: "To some.", to: "some" }, "to: "],
  ] as const) {
    const refused = await send(args);
    expect(refused.isError).toBe(true);
    expect(said(refused)).toStartWith(why);
  }
  expect(book.list()).toEqual([]);
});

test("the user's words under it are the ones the app finds, after a restart too; where there are none, nothing is sent", async () => {
  const first = await rig();
  const { broadcast } = first.book.add({
    by: { kind: "person" },
    from: null,
    text: "Nobody deploys before Friday.",
    quotes: [],
    to: { agents: true, chats: true },
    until: null,
    zone: "Asia/Shanghai",
    call: "theirs",
  });
  const quote = (words: string) => ({ text: "Wait.", quotes: [{ chat: "this", words }] });
  // This job has not got it.
  expect(said(await first.send(quote("Nobody deploys before Friday.")))).toContain(
    "the user wrote no message with",
  );
  expect(first.book.list()).toHaveLength(1);
  first.book.agentHas(broadcast.id, scout.id, JOB);
  expect((await first.send(quote("Nobody deploys before"))).isError).toBeUndefined();
  await first.book.written();

  const { book } = await rig();
  const [mine] = book.list();
  expect(mine).toMatchObject({
    text: "Wait.",
    quotes: [{ words: "Nobody deploys before Friday." }],
  });
  const kept = book.counting().at(-1);
  expect(kept && broadcastWords(kept)).toEndWith(
    `The user's own words, put here by the app:\n- 2026-12-29T10:05Z, in chat job-1 "Look around":\n    Nobody deploys before Friday.`,
  );
});
