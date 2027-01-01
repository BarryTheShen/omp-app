import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chatMention,
  ThreadId,
  type WorkThreadAuthor,
  type WorkThreadPost,
  withChatsNamed,
  withHostContext,
} from "@omp-app/contracts";
import { UsersWords } from "../authority/said";
import { Seal } from "../authority/seal";
import { deviceKeyHash, newDeviceKey } from "../devices/store";
import { WorkThreadStore } from "../threads/store";
import { createWakes } from "./wakes";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "omp-app-wakes-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const DAY = 24 * 60 * 60 * 1000;
const [AGENT, AGENT_2, TRIP, TAXES] = ["agent-1", "agent-2", "trip", "taxes"].map((id) =>
  ThreadId.parse(id),
) as [ThreadId, ThreadId, ThreadId, ThreadId];
const YOU: WorkThreadAuthor = { kind: "person" };
const named = `Ask ${chatMention(TRIP, "The trip")} when we leave`;

async function setup() {
  const clock = { now: Date.parse("2027-01-02T09:00:00Z") };
  const key = newDeviceKey();
  const seal = await Seal.open({
    appDataDir: root,
    devices: () => [{ id: "phone", keyHash: deviceKeyHash(key) }],
  });
  seal.signedIn("phone", key);
  const words = new UsersWords({ appDataDir: root, seal, now: () => clock.now });
  const threads = await WorkThreadStore.open(root, { now: () => clock.now });
  const wakes = createWakes({
    isPersistent: (chat) => chat === AGENT || chat === AGENT_2,
    words,
    threads,
    chatsOf: ({ owner }) => (owner === null ? [] : [owner]),
    now: () => clock.now,
  });
  const posts = async (chat: ThreadId, post: WorkThreadPost, by = YOU) => {
    const { id } = await threads.open(
      { title: "The trip", kind: "task", text: "Plan it", owner: chat, images: [] },
      { kind: "chat", threadId: chat, title: null },
    );
    const { entry } = await threads.post(id, post, by);
    if (by === YOU) words.posted(id, entry, "phone");
  };
  return { clock, words, posts, mayWake: (from: ThreadId, to: ThreadId) => wakes(from)(to) };
}

test("a normal chat wakes any, and a persistent agent only its like", async () => {
  const { mayWake } = await setup();
  expect(await mayWake(TAXES, TRIP)).toBe(true);
  expect(await mayWake(TAXES, AGENT)).toBe(true);
  expect(await mayWake(AGENT, AGENT_2)).toBe(true);
  expect(await mayWake(AGENT, TRIP)).toBe(false);
});

test("a chat that the user named to it with @ in a message it may wake, for seven days; no other agent may", async () => {
  const { clock, words, mayWake } = await setup();
  // As the app sends it: the names alone, which chats they are in a block behind, and what the person has open last.
  const beside = { kind: "file", title: "notes.md", uri: "/notes.md" };
  words.sent(AGENT, withHostContext(withChatsNamed(named), "vscode", beside), "phone");
  expect(await mayWake(AGENT, TRIP)).toBe(true);
  expect(await mayWake(AGENT, TAXES)).toBe(false);
  expect(await mayWake(AGENT_2, TRIP)).toBe(false);
  // A command keeps the link in its line.
  words.sent(AGENT_2, `/plan ${named}`, "phone");
  expect(await mayWake(AGENT_2, TRIP)).toBe(true);

  clock.now += 7 * DAY;
  expect(await mayWake(AGENT, TRIP)).toBe(true);
  clock.now += 1;
  expect(await mayWake(AGENT, TRIP)).toBe(false);
});

test("named in a thread of the agent's it counts too, in an entry of the user's alone", async () => {
  const { posts, mayWake } = await setup();
  await posts(AGENT, { type: "update", text: named }, { kind: "chat", threadId: AGENT, title: "" });
  await posts(TAXES, { type: "message", text: named, images: [] });
  expect(await mayWake(AGENT, TRIP)).toBe(false);
  await posts(AGENT, { type: "message", text: named, images: [] });
  expect(await mayWake(AGENT, TRIP)).toBe(true);
});

test("gone on with in another chat, whom the user named to the first counts there, for the rest of its days; its words are not that chat's", async () => {
  const { clock, words, mayWake } = await setup();
  words.sent(AGENT, withChatsNamed(named), "phone");
  await words.settled();
  const line = { at: clock.now, words: named, chats: [TAXES], seal: "" };
  await appendFile(join(root, "said", `${AGENT}.jsonl`), `${JSON.stringify(line)}\n`);
  clock.now += 6 * DAY;
  await words.goneOnWith(AGENT, AGENT_2);
  expect(await mayWake(AGENT_2, TRIP)).toBe(true);
  expect(await mayWake(AGENT_2, TAXES)).toBe(false);
  expect((await words.inChat(AGENT_2)).newest(({ words }) => words.includes("when we leave"))).toBe(
    undefined,
  );
  expect(await mayWake(AGENT, TRIP)).toBe(true);
  clock.now += DAY + 1;
  expect(await mayWake(AGENT_2, TRIP)).toBe(false);
});

test("no program makes it up: a line without the seal counts for nothing, nor one from no device", async () => {
  const { clock, words, mayWake } = await setup();
  words.sent(AGENT, withChatsNamed(named), null);
  words.sent(AGENT, "Good morning", "phone");
  await words.settled();
  const line = { at: clock.now, words: named, chats: [TRIP], seal: "" };
  await appendFile(join(root, "said", `${AGENT}.jsonl`), `${JSON.stringify(line)}\n`);
  expect(await mayWake(AGENT, TRIP)).toBe(false);
});
