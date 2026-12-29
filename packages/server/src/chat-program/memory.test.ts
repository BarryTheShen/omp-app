/** The person's memory in a chat of a harness other than omp, on a memory server of the test's own. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { withAppNotice, withAttached } from "@omp-app/contracts";
import type { ChatMessage } from "@omp-app/contracts/chat";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { type MemoryStandIn, memoryServer } from "../test-fixtures/memory-server";
import { ChatFile } from "./chat-file";
import { openMemory } from "./memory";
import { Secrets } from "./secrets";

let home = "";
let server: MemoryStandIn;
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "memory-")));
  // The tests' own folder may lie in a repository, whose name would be the project's.
  for (const folder of ["work", "work/Garden"])
    await mkdir(join(home, folder, ".git"), { recursive: true });
  server = memoryServer([
    { text: "Likes tea", type: "world", mentioned_at: "2026-01-02" },
    { text: "Has a boat" },
  ]);
});
afterEach(async () => {
  await server.stop();
  await removeTree(home);
});

const never = new AbortController().signal;

/** Sets the memory up; `more`: lines under `hindsight`. */
const set = (more: readonly string[] = [], backend = "hindsight"): Promise<number> =>
  Bun.write(
    join(home, ".omp/agent/config.yml"),
    [
      `memory: { backend: ${backend} }`,
      "hindsight:",
      `  apiUrl: ${server.url}/`,
      ...more.map((line) => `  ${line}`),
    ].join("\n"),
  );

/** A chat with its memory, in a folder of the home. */
function chat(folder = "work", env = {}) {
  const file = ChatFile.begin(join(home, "chats"), join(home, folder), (error) => {
    throw error;
  });
  const [warned, logged]: [string[], string[]] = [[], []];
  const secrets = new Secrets();
  const memory = openMemory(
    { folder: join(home, folder), home, own: join(home, ".omp/agent") },
    env,
    {
      file: () => file,
      hidden: secrets.hidden,
      warn: (words) => warned.push(words),
      log: (words) => logged.push(words),
    },
  );
  const say = (role: "user" | "assistant", text: string): ChatMessage => {
    const message = { role, content: [{ type: "text", text }], timestamp: 0 } as ChatMessage;
    file.append({ type: "message", message });
    return message;
  };
  const tool = async (name: string, params: object): Promise<string> => {
    const found = memory?.tools.find((each) => each.name === name);
    if (found === undefined) throw new Error(`no tool ${name}`);
    const { content } = await found.run(params, { agent: "main", signal: undefined });
    return content.map((part) => (part.type === "text" ? part.text : "")).join("");
  };
  return { file, memory, secrets, warned, logged, say, tool };
}

test("without omp's memory server there is no memory", async () => {
  expect(chat().memory).toBeNull();
  await set([], "mnemopi");
  expect(chat().memory).toBeNull();
  await Bun.write(
    join(home, ".omp/agent/config.yml"),
    "memory: { backend: hindsight }\nhindsight: { apiUrl: '' }",
  );
  expect(chat().memory).toBeNull();
  expect(server.asked).toEqual([]);
});

test("the agent searches it and stores in it, in omp's words", async () => {
  await set(["apiToken: letmein", "bankMission: Know the person"]);
  const { file, tool } = chat("work/Garden");
  expect(await tool("recall", { query: "drinks" })).toMatch(
    /^Found 2 relevant memories \(as of \d{4}-\d\d-\d\d \d\d:\d\d UTC\):\n\n- Likes tea \[world\] \(2026-01-02\)\n\n- Has a boat$/,
  );
  expect(
    await tool("retain", {
      items: [{ content: "Sold the boat", context: "a chat" }, { content: "Bought a bike" }],
    }),
  ).toBe("2 memories queued.");
  expect(await tool("retain", { items: [{ content: "Rides it" }] })).toBe("1 memory queued.");
  server.says([]);
  expect(await tool("recall", { query: "cars" })).toBe("No relevant memories found.");
  // The bank is made sure of once.
  expect(server.asked.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "POST /v1/default/banks/omp/memories/recall",
    "PUT /v1/default/banks/omp",
    "POST /v1/default/banks/omp/memories",
    "POST /v1/default/banks/omp/memories",
    "POST /v1/default/banks/omp/memories/recall",
  ]);
  expect(new Set(server.asked.map(({ token }) => token))).toEqual(new Set(["Bearer letmein"]));
  expect(server.asked[1]?.body).toEqual({ reflect_mission: "Know the person" });
  expect(server.stored()).toMatchObject([
    {
      content: "Sold the boat",
      context: "a chat",
      tags: ["project:garden"],
      metadata: { session_id: file.id },
    },
    { content: "Bought a bike", context: "omp" },
    { content: "Rides it" },
  ]);
  await expect(tool("recall", {})).rejects.toThrow("needs a query");
  await expect(tool("retain", { items: [] })).rejects.toThrow("needs items");
});

test("what is remembered comes with the first thing the person says, and with nothing else", async () => {
  await set(["recallMaxQueryChars: 20"]);
  const { memory, say } = chat();
  const first = (text: string) => {
    say("user", text);
    return memory?.forFirst([{ text }], never);
  };
  // A program's notice is not the person's word.
  expect(await first(withAppNotice("watch", "The build is done."))).toBeNull();
  expect(server.asked).toEqual([]);
  const words = withAttached("What do I drink in the morning?", [{ name: "a.txt", size: "1 B" }]);
  expect(await first(words)).toMatch(
    /^<memories>\n.*not written by the person.*\n\n- Likes tea \[world\] \(2026-01-02\)\n\n- Has a boat\n<\/memories>$/,
  );
  expect(server.asked[0]?.body.query).toBe("What do I drink in t");
  expect(await first("And in the evening?")).toBeNull();
  expect(server.asked).toHaveLength(1);
});

test("a long first message in letters that count for a word each is cut to what the server takes", async () => {
  await set();
  const { memory, say } = chat();
  const text = "茶".repeat(700);
  say("user", text);
  await memory?.forFirst([{ text }], never);
  expect(server.asked[0]?.body.query).toBe("茶".repeat(400));
});

test("a server that is away or slow stops nothing, and the agent is told in a sentence", async () => {
  await set(["recallTimeoutMs: 50"]);
  server.says(null);
  const slow = chat();
  slow.say("user", "hello");
  expect(await slow.memory?.forFirst([{ text: "hello" }], never)).toBeNull();
  expect(slow.warned).toEqual([
    "This chat goes on without your memory: The memory server did not answer in time.",
  ]);
  server.says(503);
  await expect(slow.tool("recall", { query: "tea" })).rejects.toThrow(
    'The memory server refused that (503): {"detail":"not today"}',
  );
  await server.stop();
  await expect(slow.tool("retain", { items: [{ content: "tea" }] })).rejects.toThrow(
    /^The memory server is not there\.$/,
  );
  slow.memory?.answered([slow.say("user", "one"), slow.say("user", "two"), slow.say("user", "3")]);
  await slow.memory?.end();
  expect(slow.logged).toEqual([
    "memory: a few turns were not stored: The memory server is not there.",
  ]);
});

test("a stop ends the search", async () => {
  await set();
  server.says(null);
  const { memory, say, warned } = chat();
  say("user", "hello");
  const stop = new AbortController();
  const found = memory?.forFirst([{ text: "hello" }], stop.signal);
  stop.abort();
  await expect(found).rejects.toThrow();
  expect(warned).toEqual([]);
});

test("the turns of a chat are stored every few, and what is left as it ends", async () => {
  await set([
    "retainMode: last-turn",
    "retainEveryNTurns: 2",
    "retainOverlapTurns: 1",
    "conversationTags: [app]",
  ]);
  const { file, memory, say } = chat();
  const turn = (text: string): void => {
    memory?.answered([say("user", text), say("assistant", `re: ${text}`)]);
  };
  for (const text of ["one", "two", "three"]) turn(text);
  await memory?.end();
  const words = (each: { content: string }): string[] =>
    each.content.split("\n").filter((line) => !line.startsWith("["));
  expect(server.stored().map(words)).toEqual([
    ["one", "", "re: one", "", "two", "", "re: two"],
    ["two", "", "re: two", "", "three", "", "re: three"],
  ]);
  expect(server.stored()[0]).toMatchObject({
    timestamp: file.startedAt,
    context: "omp",
    document_id: expect.stringMatching(new RegExp(`^${file.id}-\\d+$`)),
    metadata: { session_id: file.id },
    tags: ["project:work", "app"],
    update_mode: "replace",
  });
  // Nothing was said since.
  await memory?.end();
  expect(server.stored()).toHaveLength(2);
});

test("a secret saved after it was said is stored without its value", async () => {
  await set();
  const { memory, secrets, say } = chat();
  const said = [say("user", "it is hunter22"), say("assistant", "thanks")];
  const placeholder = "$$KEY_ABCDEFGHJKMN$$";
  secrets.take({ hiding: true, secrets: [{ name: "Key", value: "hunter22", placeholder }] });
  memory?.answered(said);
  await memory?.end();
  expect(server.stored()[0]?.content).toContain(`it is ${placeholder}`);
});

test("where the person keeps each chat whole it is one document, until a summary takes messages out of it", async () => {
  await set(["retainEveryNTurns: 1"]);
  const { file, memory, say } = chat();
  memory?.answered([say("user", "one")]);
  memory?.answered([say("user", "two")]);
  file.append({ type: "compaction", summary: "They counted.", tokensBefore: 1 });
  memory?.answered([say("user", "three")]);
  await memory?.end();
  const ids = server.stored().map((each) => each.document_id);
  expect(ids).toEqual([file.id, file.id, expect.stringMatching(/-\d+$/)]);
  expect(server.stored()[1]?.content).toContain("one");
});

/** omp's own search, and its own form of a chat's turns, for each folder; to compare with. */
const OMPS = `
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import "@oh-my-pi/pi-coding-agent/config/all-settings";
import { computeBankScope } from "@oh-my-pi/pi-coding-agent/hindsight/bank";
import { createHindsightClient } from "@oh-my-pi/pi-coding-agent/hindsight/client";
import { loadHindsightConfig } from "@oh-my-pi/pi-coding-agent/hindsight/config";
import { prepareRetentionTranscript } from "@oh-my-pi/pi-coding-agent/hindsight/content";
const { folders, messages } = JSON.parse(process.argv.at(-1));
for (const cwd of folders) {
  const config = loadHindsightConfig(await Settings.loadReadOnly({ cwd }));
  const { bankId, retainTags: tags, recallTags, recallTagsMatch: tagsMatch } = computeBankScope(config, cwd);
  const client = createHindsightClient(config);
  const { recallBudget: budget, recallMaxTokens: maxTokens, recallTypes: types } = config;
  await client.recall(bankId, "tea", { budget, maxTokens, types: types.length ? types : undefined, tags: recallTags, tagsMatch });
  const { transcript } = prepareRetentionTranscript(messages, true, { includeTimestamps: true });
  await client.retain(bankId, transcript, { documentId: "d", context: config.retainContext, metadata: { session_id: "s" }, tags, timestamp: new Date(0), async: true, updateMode: "replace" });
}
`;

test("the server is asked as omp asks it, in every kind of folder", async () => {
  await set([
    "bankId: mine",
    "bankIdPrefix: my",
    "recallBudget: high",
    "recallMaxTokens: 2000",
    "recallTypes: [world]",
  ]);
  await Bun.write(join(home, "Repo/.git/HEAD"), "ref: refs/heads/main\n");
  await Bun.write(join(home, "Repo/.git/config"), "[core]\n\trepositoryformatversion = 0\n");
  await Bun.write(join(home, "Repo/.git/objects/x"), "");
  await Bun.write(join(home, "Repo/.git/refs/x"), "");
  await Bun.write(join(home, "Repo/.git/worktrees/one/commondir"), "../..\n");
  await Bun.write(join(home, "Repo/.git/worktrees/one/HEAD"), "ref: refs/heads/one\n");
  await Bun.write(join(home, "Repo/.git/worktrees/one/gitdir"), join(home, "trees/one/.git\n"));
  await Bun.write(
    join(home, "trees/one/.git"),
    `gitdir: ${join(home, "Repo/.git/worktrees/one")}\n`,
  );
  await Bun.write(join(home, "alone/.git/HEAD"), "ref: refs/heads/main\n");
  await Bun.write(join(home, "alone/.git/objects/x"), "");
  await Bun.write(join(home, "alone/.git/refs/x"), "");
  await Bun.write(
    join(home, "alone/.omp/config.yml"),
    "hindsight: { scoping: per-project, bankId: other }",
  );
  await Bun.write(join(home, "all/.git/HEAD"), "ref: refs/heads/main\n");
  await Bun.write(join(home, "all/.git/objects/x"), "");
  await Bun.write(join(home, "all/.git/refs/x"), "");
  await Bun.write(
    join(home, "all/.omp/config.yml"),
    "hindsight: { scoping: global, recallTypes: [] }",
  );
  const folders = ["Repo", "trees/one", "alone", "all"];
  const at = "2026-01-02T03:04:05.000Z";
  const messages = [
    { role: "user", content: "Tea, please", timestamp: at },
    { role: "assistant", content: "<memories>old</memories>Here it is.", timestamp: at },
  ];
  const omp = Bun.spawn(
    [
      process.execPath,
      "-e",
      OMPS,
      JSON.stringify({ folders: folders.map((each) => join(home, each)), messages }),
    ],
    {
      cwd: resolve(import.meta.dir, "../.."),
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: tmpdir() },
      stderr: "pipe",
    },
  );
  const wrong = await new Response(omp.stderr).text();
  expect([await omp.exited, wrong]).toEqual([0, wrong]);
  const omps = server.asked.splice(0);

  for (const folder of folders) {
    const { memory, say, tool } = chat(folder);
    await tool("recall", { query: "tea" });
    for (const { role, content } of messages) say(role as "user", content);
    memory?.answered([say("user", "...")]);
    await memory?.end();
  }
  const form = ({ method, path, body }: (typeof omps)[number]) => ({
    method,
    path,
    body: {
      ...body,
      items: body.items?.map((item) => ({
        ...item,
        content: item.content.replace(/\[timestamp: .*\]/g, `[timestamp: ${at}]`),
        document_id: "d",
        timestamp: "t",
        metadata: { session_id: "s" },
      })),
    },
  });
  const ours = server.asked.filter(({ method }) => method !== "PUT");
  expect(ours.map(form)).toEqual(omps.map(form));
  expect(omps).toHaveLength(2 * folders.length);
}, 30_000);
