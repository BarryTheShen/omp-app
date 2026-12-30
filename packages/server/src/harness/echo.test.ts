/**
 * Chats of a harness other than omp, as an app sees them: a whole server with the echo (`test/harness-echo/`), on a
 * computer where omp cannot run. One beside a real omp's: `test/e2e/d2-detached-hosts.test.ts`.
 */
import { afterEach, test as everywhere, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AddTaskArgs,
  AgentsPort,
  type AppFailure,
  type ChatOpenResult,
  ChatSessionPort,
  FolderPath,
  type OpenThreadArgs,
  PasteFileStore,
  SecretStore,
  SessionFilePath,
  SessionFileStore,
  StatsPort,
  TasksPort,
  ThreadId,
  TodosPort,
  type UsageRule,
  WakeUpsPort,
  WorkThreadsPort,
  withAttached,
  YourYesPort,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import type { ChatMessage } from "@omp-app/contracts/chat";
import type { ChatHostMethod, ChatHostMethodMap } from "@omp-app/contracts/chat-host";
import { scout } from "../../test/e2e/agents-rig";
import { crash, endServers, type RunningServer, setup, until } from "../../test/e2e/whole-server";
import { ECHO_METHODS } from "../../test/harness-echo/echo";
import { echoHarness } from "../../test/harness-echo/harness";
import { ACCESS_SSH_CONFIG_ENV } from "../chat-program/access-note";
import { runMaintenance } from "../launcher/maintenance-cli";
import { type MemoryStandIn, memoryServer } from "../test-fixtures/memory-server";

// The echo's program runs as the server's own chats do on Linux: in a session of its own, looked after in `/proc`.
const test = everywhere.skipIf(process.platform !== "linux");

const TEST_MS = 60_000;
let memory: MemoryStandIn | undefined;
afterEach(async () => {
  await endServers();
  await memory?.stop();
  memory = undefined;
}, TEST_MS);

/** A computer with the echo and without omp. */
const computer = () => setup("60000", {}, { harnesses: (at) => [echoHarness(at)], omp: false });

/** What an app that knows of harnesses asks of a server, in one folder. */
function appOn({ client }: RunningServer, at: string) {
  const folder = FolderPath.parse(at);
  const chats = client.port(ChatSessionPort);
  const store = client.port(SessionFileStore);
  const request = <M extends ChatHostMethod>(
    threadId: ThreadId,
    method: M,
    params: ChatHostMethodMap[M]["params"],
    more: { registrationOwner?: string } = {},
  ) =>
    chats.request({ threadId, method, params, ...more }) as Promise<ChatHostMethodMap[M]["result"]>;
  return {
    client,
    chats,
    request,
    open: (args: OpenThreadArgs): Promise<ChatOpenResult> =>
      chats.open({ ...args, harnesses: true }),
    openNew: (harness = "echo", folderPath = folder): Promise<ChatOpenResult> =>
      chats.open({ folderPath, start: "new", harness, harnesses: true }),
    /** Sends a message, and waits for the reply. */
    say: async (threadId: ThreadId, text: string): Promise<void> => {
      const state = () => request(threadId, "get_state", {});
      const { messageCount: before } = await state();
      await request(threadId, "prompt", { text });
      await until(async () => {
        const { isSettled, messageCount } = await state();
        return isSettled && messageCount === before + 2;
      }, 10_000);
    },
    /** The chats of the folder: every harness's, or as an app from before asks. */
    listed: async (harnesses = true) =>
      (await store.listSessions({ folder, ...(harnesses ? { harnesses } : {}) })).sessions,
  };
}

/** What was said in a chat and answered by tools, by its file: whose words, and the words. */
async function saidIn(sessionFile: string): Promise<(readonly [role: string, text: string])[]> {
  // (The last piece is empty, or a line that is being written.)
  const lines = (await Bun.file(sessionFile).text()).split("\n").slice(0, -1);
  return lines
    .flatMap((line): Extract<ChatMessage, { content: unknown }>[] => JSON.parse(line).message ?? [])
    .flatMap(({ role, content }) =>
      (typeof content === "string" ? [] : content).flatMap((part) =>
        part.type === "text" ? [[role, part.text] as const] : [],
      ),
    );
}

type Chat = Pick<ChatOpenResult, "threadId" | "sessionFile">;

/** What the echo answers in a chat. */
async function answerTo(
  app: ReturnType<typeof appOn>,
  { threadId, sessionFile }: Chat,
  text: string,
): Promise<string> {
  const before = existsSync(sessionFile) ? (await saidIn(sessionFile)).length : 0;
  await app.request(threadId, "prompt", { text, streamingBehavior: "followUp" });
  let answer: string | undefined;
  await until(async () => {
    const said = existsSync(sessionFile) ? (await saidIn(sessionFile)).slice(before) : [];
    const asked = said.findIndex(([role, words]) => role === "user" && words === text);
    answer = said.slice(asked + 1).find(([role]) => role === "assistant")?.[1];
    return asked !== -1 && answer !== undefined;
  }, 20_000);
  return answer ?? "";
}

/** The same once one of the app's tools that its agent was told to call has answered. */
const calling = (
  app: ReturnType<typeof appOn>,
  chat: Chat,
  tool: string,
  args: object,
  agent: "call" | "sub" = "call",
): Promise<string> => answerTo(app, chat, `${agent}_tool ${tool} ${JSON.stringify(args)}`);

/** What a call is refused with. */
const refusal = (call: Promise<unknown>) =>
  call.then(
    () => ({ code: "none", message: "it was taken" }),
    (failure: AppFailure) => failure.appError,
  );

test(
  "it is opened, answered and listed, goes on under the next server, and is found again once its program is gone",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId, harness, methods } = await app.openNew();
    expect(harness).toBe("echo");
    expect([...methods].sort()).toEqual([...ECHO_METHODS].sort());
    await app.say(threadId, "hello there");
    const row = { id: threadId, harness: "echo", firstPrompt: "hello there" };
    expect(await app.listed()).toMatchObject([{ ...row, messageCount: 2 }]);
    expect(await app.listed(false)).toEqual([]);
    // Another harness's problem is none of the echo's.
    expect((await refusal(app.openNew("omp"))).message).toContain("omp");

    await pc.stop(first);
    const second = await pc.start();
    const next = appOn(second, pc.folder);
    expect((await next.open({ threadId })).harness).toBe("echo");
    await next.say(threadId, "and again");
    // What the server before had read of the file is shown at first, and read again beside it.
    await until(async () => (await next.listed())[0]?.messageCount === 4, 10_000);
    expect(await next.listed()).toMatchObject([row]);

    await pc.stop(second);
    await crash(pc.folder);
    const last = appOn(await pc.start(), pc.folder);
    const folderPath = FolderPath.parse(pc.folder);
    const newest = await last.open({ folderPath, start: "latest", harness: "echo" });
    expect(newest).toMatchObject({ threadId, harness: "echo" });
    expect(await last.request(threadId, "get_state", {})).toMatchObject({ messageCount: 4 });
  },
  TEST_MS,
);

test(
  "two pages that open it at once are both told what its program can do",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    await app.say(threadId, "hello there");
    await pc.stop(first);
    await crash(pc.folder);
    const next = appOn(await pc.start(), pc.folder);
    // The second one joins the first one's, whose program is only starting.
    for (const { methods } of await Promise.all([next.open({ threadId }), next.open({ threadId })]))
      expect([...methods].sort()).toEqual([...ECHO_METHODS].sort());
  },
  TEST_MS,
);

test(
  "what its program lacks is not sent: what an app reads as it opens a chat is none, the rest is refused in words",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    const ask = app.request;

    expect(await app.chats.setSubagentSubscription({ threadId, level: "progress" })).toEqual({
      level: "off",
    });
    const updates = { messageUpdates: "delta" } as const;
    expect(await app.chats.setEventOptions({ threadId, ...updates })).toEqual(updates);
    expect(await ask(threadId, "get_subagents", {})).toEqual({ subagents: [] });
    expect(await ask(threadId, "get_plan_mode", {})).toEqual({ enabled: false, available: false });
    expect(await ask(threadId, "goal", { op: "get" })).toEqual({ goal: null, state: null });
    // No question of its agent's comes as a card, whatever the app can draw.
    for (const method of ["set_ask_dialog", "set_form_dialog"] as const)
      expect(await ask(threadId, method, { enabled: true })).toEqual({ enabled: false });
    // A side panel offers its tools to each chat it shows: this one takes none of them.
    const panel = { registrationOwner: "panel" };
    const tools = [{ name: "page", description: "The page", parameters: {} }];
    expect(await ask(threadId, "set_host_tools", { tools }, panel)).toEqual({ toolNames: [] });
    // Where a file sent along goes, by the chat's own file.
    const { folder } = await ask(threadId, "local_folder", {});
    expect(folder).toStartWith(sessionFile.replace(/\.jsonl$/, ""));

    const refused = { code: "permission", message: "This chat cannot do that.", retryable: false };
    expect(await refusal(ask(threadId, "fork", { entryId: "1" }))).toEqual(refused);
    expect(await refusal(ask(threadId, "goal", { op: "drop" }))).toEqual(refused);
  },
  TEST_MS,
);

test(
  "a version of the app that does not know its harness says so and leaves it be: what waits for it goes once one that does is back",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    await app.say(threadId, "hello");
    await pc.stop(first);
    await crash(pc.folder);
    const asLeft = await Bun.file(sessionFile).text();

    const older = await pc.start({ harnesses: () => [] });
    const back = appOn(older, pc.folder);
    const words = `This chat needs a newer version of ${brand.name}`;
    const said = await refusal(back.open({ threadId }));
    expect(said).toMatchObject({ code: "unavailable", retryable: false });
    expect(said.message).toStartWith(words);
    // One that is nowhere is still told from it.
    const nowhere = ThreadId.parse(crypto.randomUUID());
    expect(await refusal(back.open({ threadId: nowhere }))).toMatchObject({
      notFoundReason: "chat_gone",
    });
    expect(await back.listed()).toEqual([]);

    const queue = older.client.port(TasksPort);
    const free = { kind: "free" } as const;
    const folder = FolderPath.parse(pc.folder);
    await queue.add({ text: "go on", target: { kind: "chat", threadId }, when: free });
    await queue.add({
      text: "begin",
      target: { kind: "new", folder, harness: "echo" },
      when: free,
    });
    const waits = { state: "waiting", problem: expect.stringContaining(words) };
    await until(
      async () => (await queue.list({})).tasks.every(({ problem }) => problem !== null),
      10_000,
    );
    // An app from before is not told of a harness.
    expect((await queue.list({})).tasks).toMatchObject([waits, waits]);
    expect((await queue.list({})).tasks[1]?.target).toEqual({ kind: "new", folder });
    expect((await queue.list({ harnesses: true })).tasks[1]?.target).toMatchObject({
      harness: "echo",
    });
    expect(await Bun.file(sessionFile).text()).toBe(asLeft);
    await pc.stop(older);

    const newer = appOn(await pc.start(), pc.folder);
    await until(async () => {
      const chats = await newer.listed();
      return chats.reduce((all, { messageCount }) => all + (messageCount ?? 0), 0) === 6;
    }, 20_000);
    const chats = await newer.listed();
    expect(chats.map((chat) => [chat.harness, chat.firstPrompt, chat.messageCount])).toEqual(
      expect.arrayContaining([
        ["echo", "hello", 4],
        ["echo", "begin", 2],
      ]),
    );
    const { tasks } = await newer.client.port(TasksPort).list({});
    expect(tasks.map(({ state, problem }) => [state, problem])).toEqual([
      ["sent", null],
      ["sent", null],
    ]);
  },
  TEST_MS,
);

test(
  "a wake-up of a chat whose harness this version does not have stays on, and comes once one that has it runs",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    await app.say(threadId, "hello");
    const due = Math.floor(Date.now() / 60_000 - 120) * 60_000;
    await first.client.port(WakeUpsPort).set({
      id: "morning",
      chat: threadId,
      days: [0, 1, 2, 3, 4, 5, 6],
      at: new Date(due).toISOString().slice(11, 16),
      zone: "UTC",
      text: "Look around.",
      on: true,
    });
    await pc.stop(first);
    await crash(pc.folder);
    // As if it had been due while no server ran.
    const file = join(pc.appDataDir, "wake-ups.json");
    const kept = (await Bun.file(file).json()) as { wakeUps: object[] };
    const wakeUps = kept.wakeUps.map((each) => ({ ...each, seen: due - 60_000 }));
    await Bun.write(file, JSON.stringify({ ...kept, wakeUps }));

    const older = await pc.start({ harnesses: () => [] });
    const rung = async ({ client }: RunningServer) =>
      (await client.port(WakeUpsPort).list({})).wakeUps[0];
    await until(async () => {
      const now = await rung(older);
      return now?.waits === true || now?.on === false;
    }, 10_000);
    expect(await rung(older)).toMatchObject({ on: true, waits: true, last: due, problem: null });
    await pc.stop(older);

    const newer = await pc.start();
    await until(async () => (await rung(newer))?.waits === false, 20_000);
    const back = appOn(newer, pc.folder);
    await until(async () => (await back.listed())[0]?.messageCount === 4, 20_000);
    expect(await rung(newer)).toMatchObject({ on: true, last: due, problem: null });
  },
  TEST_MS,
);

test(
  "omp's limits are not its: they set nothing for it, and what it spends is no part of them",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    // The provider omp's own chats use too.
    await app.request(threadId, "set_model", { provider: "anthropic", modelId: "echo" });
    await app.say(threadId, "hello");

    const rule = (more: Partial<UsageRule>): UsageRule => ({
      id: "r1",
      name: "Nights",
      chats: [threadId],
      fiveHourAt: null,
      weeklyAt: null,
      paceAt: null,
      hours: null,
      enabled: true,
      ...more,
    });
    const atReset: AddTaskArgs = {
      text: "go on",
      target: { kind: "chat", threadId },
      when: { kind: "reset" },
    };
    for (const [call, words] of [
      [app.chats.setUsagePause({ threadId, percent: 90 }), "A rule by the clock can"],
      [app.chats.setUsageBudget({ threadId, percent: 20 }), "a part of a limit"],
      [app.chats.setUsageRule(rule({ weeklyAt: 80 })), "cannot list a chat of Echo"],
      [app.client.port(TasksPort).add(atReset), "Queue the message for when the chat is free"],
    ] as const)
      expect(await refusal(call)).toMatchObject({
        code: "permission",
        message: expect.stringContaining(words),
      });
    expect(
      await app.chats.setUsageRule(rule({ hours: { from: "23:00", to: "08:00" } })),
    ).toBeNull();

    const pause = { paused: true };
    expect(await app.chats.pauseProvider({ providerId: "anthropic", ...pause })).toEqual({
      chats: 0,
    });
    expect(await app.chats.pauseAll(pause)).toEqual({ chats: 1 });

    await pc.stop(first);
    expect(existsSync(join(pc.appDataDir, "usage-shares.json"))).toBeFalse();
    // Nor for one that is closed.
    await crash(pc.folder);
    const { chats } = appOn(await pc.start(), pc.folder);
    expect((await refusal(chats.setUsageRule(rule({ fiveHourAt: 90 })))).message).toContain("Echo");
  },
  TEST_MS,
);

test(
  "a second device that joins in the middle of a reply gets the whole of it",
  async () => {
    const pc = await computer();
    const running = await pc.start();
    const app = appOn(running, pc.folder);
    const { threadId } = await app.openNew();
    // A word takes 5 ms.
    const text = Array.from({ length: 400 }, (_, at) => `word-${at}`).join(" ");
    await app.request(threadId, "prompt", { text });

    const other = appOn(pc.link(running), pc.folder);
    expect((await other.open({ threadId })).harness).toBe("echo");
    const seen: string[] = [];
    const events = await other.client.subscribe(ChatSessionPort, "event", { scope: threadId });
    events.onEvent((payload) => {
      if (payload.kind === "event") seen.push(payload.event.type);
      if (payload.kind === "event" && payload.event.type === "message_end")
        seen.push(JSON.stringify(payload.event.message));
    });
    expect((await other.request(threadId, "get_state", {})).isStreaming).toBeTrue();
    await until(() => seen.includes("prompt_result"), 20_000);
    expect(seen.join("\n")).toContain(`"text":"${text}"`);
    other.client.dispose();
  },
  TEST_MS,
);

test(
  "a reply its program ends in the middle of is taken up by the next one, and what waited is sent after it",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    const long = Array.from({ length: 1_000 }, (_, at) => `word-${at}`).join(" ");
    await app.request(threadId, "prompt", { text: long });
    const waits = { text: "and then this", streamingBehavior: "followUp" } as const;
    await app.request(threadId, "prompt", waits);
    await crash(pc.folder);

    const said = () => saidIn(sessionFile);
    await until(async () => (await said()).at(-1)?.join() === "assistant,and then this", 20_000);
    const told = expect.stringContaining("ended in the middle of your reply");
    expect(await said()).toEqual([
      ["user", long],
      ["user", told],
      ["assistant", told],
      ["user", "and then this"],
      ["assistant", "and then this"],
    ]);
  },
  TEST_MS,
);

test(
  "an update of omp neither counts it nor pauses it",
  async () => {
    const pc = await computer();
    const running = await pc.start();
    const app = appOn(running, pc.folder);
    const { threadId } = await app.openNew();
    await app.say(threadId, "hello");
    const link = { origin: new URL(running.server.url).origin, token: running.server.token };
    expect(await runMaintenance({ action: "status" }, link)).toMatchObject({ chats: [] });
    expect(await runMaintenance({ action: "pause" }, link)).toEqual({ paused: 0 });
    // It goes on as if nothing were.
    await app.say(threadId, "and again");
    expect(await app.chats.pauseAll({ paused: true, harness: "echo" })).toEqual({ chats: 1 });
  },
  TEST_MS,
);

test(
  "it does not start in an agent's folder: only omp's program is made to stand behind the wall",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    await app.client.port(AgentsPort).save({ agent: scout, revision: null });
    const home = FolderPath.parse(join(pc.appDataDir, "agents", scout.id, "home"));
    expect(await refusal(app.openNew("echo", home))).toMatchObject({
      code: "conflict",
      message: "Scout works with omp only: start this chat in a folder of yours.",
    });
  },
  TEST_MS,
);

test(
  "its agent opens a thread, posts and asks in it, adds to the shared to-do list and says what the chat is",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    const chat = await app.openNew();
    const threads = app.client.port(WorkThreadsPort);

    const work = { title: "Slow start", kind: "bug", text: "It takes 30 s." };
    expect(await calling(app, chat, "thread_open", work)).toStartWith("Opened thread ");
    const [thread] = (await threads.list({})).threads;
    if (thread === undefined) throw new Error("no thread was opened");
    const { id } = thread;
    expect(thread).toMatchObject({ title: "Slow start", kind: "bug", owner: chat.threadId });
    await calling(app, chat, "thread_update", { id, text: "Found it.", eta: "+2h" });
    const questions = [{ id: "how", type: "decide", question: "Mend it now?" }];
    await calling(app, chat, "thread_ask", { id, questions });
    const { summary, entries } = await threads.read({ id });
    expect(summary).toMatchObject({ state: "open", unanswered: 1 });
    const by = { kind: "chat", threadId: chat.threadId };
    expect(entries).toMatchObject([
      { type: "created", by, text: "It takes 30 s." },
      { type: "update", by, text: "Found it." },
      { type: "question", by, questions: [{ id: "how", question: "Mend it now?" }] },
    ]);
    const answer = { picked: [], typed: "yes, today", skipped: false };
    await threads.answer({ id, ask: entries[2]?.id ?? "", questionId: "how", answer });
    await until(
      async () =>
        (await saidIn(chat.sessionFile)).some(
          ([role, text]) => role === "assistant" && text.includes("yes, today"),
        ),
      20_000,
    );

    await calling(app, chat, "shared_todos", { action: "add", title: "Water the plants" });
    const todos = async () => (await app.client.port(TodosPort).list({})).items;
    expect(await todos()).toMatchObject([{ title: "Water the plants", createdBy: by }]);
    expect(await calling(app, chat, "persistent_agent", { persistent: true })).toContain(
      "is a persistent agent now",
    );

    // What only the chat's own agent may do.
    const sub = (tool: string, args: object) => calling(app, chat, tool, args, "sub");
    expect(await sub("thread_open", work)).toContain("A subagent only reads Workbench");
    expect(await sub("shared_todos", { action: "add", title: "More" })).toContain("can only list");
    expect(await sub("persistent_agent", { persistent: false })).toContain(
      "Only the chat's own agent",
    );
    expect(await sub("broadcast", { text: "All", to: "all", hours: 1 })).toContain(
      "to all: put it",
    );
    expect(await sub("thread_read", { id })).toContain("Found it.");
    expect((await threads.list({})).threads).toHaveLength(1);
    expect(await todos()).toHaveLength(1);
  },
  TEST_MS,
);

test(
  "a file sent in a thread is named by its path to whoever reads the thread, also once another chat leads it",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const [lead, other] = [await app.openNew(), await app.openNew()];
    const threads = app.client.port(WorkThreadsPort);
    const { folder } = await app.client.port(PasteFileStore).folder({ threadId: lead.threadId });
    const path = join(folder, "a list.txt");
    await writeFile(path, "bread and butter");
    const { id } = await threads.open({
      title: "Shopping",
      kind: "task",
      text: withAttached("This is the list.", [{ name: "a list.txt", size: "16 B" }]),
      to: { kind: "chat", threadId: lead.threadId },
      images: [],
    });
    // Its chat is told of it, and its agent opens the file.
    await until(
      async () =>
        existsSync(lead.sessionFile) &&
        (await saidIn(lead.sessionFile)).at(-1)?.join() === "assistant,bread and butter",
      20_000,
    );
    const named = `  - \`${path}\` (16 B)`;
    for (const chat of [lead, other]) {
      const read = await calling(app, chat, "thread_read", { id });
      expect(read).toContain(named);
      expect(read).not.toContain("local://");
    }
    await threads.setOwner({ id, owner: other.threadId });

    await pc.stop(first);
    await crash(pc.folder);
    const next = appOn(await pc.start(), pc.folder);
    for (const { threadId } of [lead, other]) await next.open({ threadId });
    expect(await calling(next, other, "thread_read", { id })).toContain(named);
    const earlier = await answerTo(next, lead, "earlier");
    expect(earlier).toContain(`\n- \`${path}\` (16 B)\n`);
    expect(earlier).not.toContain("local://");
    // To the person's app the thread is as it was.
    const [opened] = (await next.client.port(WorkThreadsPort).read({ id })).entries;
    expect(opened).toMatchObject({ text: expect.stringContaining("`local://a list.txt`") });
  },
  TEST_MS,
);

test(
  "it is told what every chat is: the user's list as it is when the chat starts, the linked computers, and nothing of omp's",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    const computers = join(pc.folder, "ssh_config");
    await writeFile(computers, "Host laptop\n");
    const before = Bun.env[ACCESS_SSH_CONFIG_ENV];
    Bun.env[ACCESS_SSH_CONFIG_ENV] = computers;
    try {
      await app.client.port(YourYesPort).save({ lines: ["Selling the boat"] });
      const chat = await app.openNew();
      const told = (words: string) => answerTo(app, chat, `told ${words}`);
      expect(await told("Selling")).toBe("- Selling the boat");
      expect(await told("server: laptop")).toContain(`ssh -F ${computers} <name>`);
      expect(await told('app-notice source="…"')).toContain("is named there by its path.");
      // It answers with what it was sent where nothing of what it is told has the words.
      expect(await told("ask_async")).toBe("told ask_async");
    } finally {
      if (before === undefined) delete Bun.env[ACCESS_SSH_CONFIG_ENV];
      else Bun.env[ACCESS_SSH_CONFIG_ENV] = before;
    }
  },
  TEST_MS,
);

test(
  "it is told what the person wrote for their chats, and reads a skill by its name, also after a restart",
  async () => {
    const pc = await computer();
    const skill = (description: string) => `---\ndescription: ${description}\n---\nTwo sugars.\n`;
    await mkdir(join(pc.folder, ".git"));
    for (const [path, text] of [
      [join(pc.agentDir, "AGENTS.md"), "Speak plainly to everybody."],
      [join(pc.agentDir, "RULES.md"), "Always plainly."],
      [join(pc.agentDir, "managed-skills/coffee/SKILL.md"), skill("Make plainly coffee")],
      [join(pc.agentDir, "managed-skills/tea/SKILL.md"), skill("Make plainly tea")],
      [join(pc.folder, ".omp/AGENTS.md"), "Name things plainly here."],
      [join(pc.folder, ".omp/RULES.md"), "Never push, plainly."],
      [join(pc.folder, ".omp/config.yml"), "skills: { manualSkills: [tea] }"],
    ] as const)
      await Bun.write(path, text);
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const chat = await app.openNew();
    const all = [
      "Speak plainly to everybody.",
      "Name things plainly here.",
      "Always plainly.",
      "Never push, plainly.",
      "- coffee: Make plainly coffee",
    ].join("\n\n");
    expect(await answerTo(app, chat, "told plainly")).toBe(all);
    expect(await answerTo(app, chat, "read skill://coffee")).toContain("Two sugars.");
    // One that is not listed is there by its name.
    expect(await answerTo(app, chat, "read skill://tea")).toContain("Make plainly tea");
    expect(await answerTo(app, chat, "read skill://cofee")).toContain("By a name like it: coffee.");

    await pc.stop(first);
    await crash(pc.folder);
    await Bun.write(join(pc.agentDir, "RULES.md"), "Always plainly, and briefly.");
    const next = appOn(await pc.start(), pc.folder);
    await next.open({ threadId: chat.threadId });
    expect(await answerTo(next, chat, "told plainly")).toBe(
      all.replace("Always plainly.", "Always plainly, and briefly."),
    );
  },
  TEST_MS,
);

test(
  "it goes back to an earlier message and on from there, also under the next server; what it came to has both ways",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const chat = await app.openNew();
    const { threadId } = chat;
    const sessionFile = SessionFilePath.parse(chat.sessionFile);
    /** What was said in the chat as an app shows it, with the entries. */
    const shown = async ({ client }: RunningServer) => {
      const { entries } = await client.port(SessionFileStore).readEntryWindow({ sessionFile });
      return entries.flatMap((entry) => {
        const { id, message } = entry as { id: string; message?: ChatMessage };
        if (message === undefined || !("content" in message)) return [];
        const [part] = message.content as readonly { readonly text?: string }[];
        return [{ id, text: `${message.role} ${part?.text}` }];
      });
    };
    const words = async (server: RunningServer) => (await shown(server)).map(({ text }) => text);
    for (const text of ["one", "two", "three"]) await app.say(threadId, text);
    const second = (await shown(first)).find(({ text }) => text === "user two");
    const went = await app.request(threadId, "navigate_tree", { entryId: second?.id ?? "" });
    expect(went).toMatchObject({ cancelled: false, editorText: "two", editorImages: [] });
    expect(await words(first)).toEqual(["user one", "assistant one"]);
    // Nor does an app that opens it now hear of what it left, though that has only just been said.
    const heard: string[] = [];
    const follows = await first.client.subscribe(ChatSessionPort, "event", {
      scope: threadId,
      afterSeq: 0,
      onEvent: (payload) => heard.push(JSON.stringify(payload)),
    });
    await until(() => heard.some((event) => event.includes('"leaf_changed"')), 10_000);
    expect(heard.filter((event) => /two|three/.test(event))).toEqual([]);
    await follows.unsubscribe();
    // Its model is given nothing of what it left.
    expect(await answerTo(app, chat, "earlier")).toBe("one");
    const spent = async ({ client }: RunningServer) =>
      (await client.port(StatsPort).chat({ file: sessionFile })).chat;
    expect(await app.request(threadId, "get_session_stats", {})).toMatchObject({
      sessionFile,
      userMessages: 2,
      assistantMessages: 2,
    });
    expect(await spent(first)).toMatchObject({ requests: 4, tokens: 8, unpriced: 4 });

    await pc.stop(first);
    await crash(pc.folder);
    const second_ = await pc.start();
    const next = appOn(second_, pc.folder);
    await next.open({ threadId });
    const now = ["user one", "assistant one", "user earlier", "assistant one"];
    expect(await words(second_)).toEqual(now);
    expect(await answerTo(next, chat, "earlier")).toBe("one\n\nearlier");
    expect(await spent(second_)).toMatchObject({ requests: 5 });
  },
  TEST_MS,
);

test(
  "what is typed after a / is listed: it is summed up as asked, and a skill that is named is read",
  async () => {
    const pc = await computer();
    await mkdir(join(pc.folder, ".omp", "skills", "baking"), { recursive: true });
    await writeFile(
      join(pc.folder, ".omp", "skills", "baking", "SKILL.md"),
      "---\nname: baking\ndescription: Bread and cakes\n---\nWarm the oven first.\n",
    );
    const app = appOn(await pc.start(), pc.folder);
    const chat = await app.openNew();
    const { commands } = await app.request(chat.threadId, "get_available_commands", {});
    expect(commands).toMatchObject([
      { name: "compact", source: "builtin" },
      { name: "skill:baking", description: "Bread and cakes", source: "skill" },
    ]);
    const typed = "/skill:baking a loaf";
    expect(await answerTo(app, chat, typed)).toBe(
      'Use the skill "baking" for this: read `skill://baking` first, and do as it says.\n\na loaf',
    );
    // As it was typed, for the person.
    expect((await saidIn(chat.sessionFile))[0]).toEqual(["user", typed]);
    const { resultFollows } = await app.request(chat.threadId, "prompt", { text: "/compact oven" });
    expect(resultFollows).toBe(false);
    await until(
      async () => (await Bun.file(chat.sessionFile).text()).includes("Kept: oven"),
      10_000,
    );
  },
  TEST_MS,
);

test(
  "it gets a name after its first answer, which the person's own replaces for good; without one it stands under its first message",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    const [named, unnamed] = [await app.openNew(), await app.openNew()];
    const titles = async () => {
      const all = new Map((await app.listed()).map(({ id, title }) => [id, title]));
      return [named, unnamed].map(({ threadId }) => all.get(threadId) ?? null);
    };
    await app.say(unnamed.threadId, "about nothing");
    await app.say(named.threadId, "about the garden");
    await until(async () => (await titles())[0] === "the garden", 10_000);
    expect(await titles()).toEqual(["the garden", null]);
    expect((await app.request(named.threadId, "get_state", {})).sessionName).toBe("the garden");
    await app.request(named.threadId, "set_session_name", { name: "Mine" });
    await app.say(named.threadId, "about the sea");
    await app.say(unnamed.threadId, "about the sea");
    await until(async () => (await titles())[0] === "Mine", 10_000);
    expect(await titles()).toEqual(["Mine", null]);
  },
  TEST_MS,
);

test(
  "a saved secret's value is in nothing it says or keeps, only in its commands, also of one saved or removed meanwhile",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const store = first.client.port(SecretStore);
    const value = "made-up-value-0001";
    const { placeholder } = await store.add({ name: "ONE", value });
    const chat = await app.openNew();
    // As it is given to a model: the length of the placeholder's words, or of the value's.
    const length = (of: string | null) => `run printf %s '${of}' | wc -c`;
    expect((await answerTo(app, chat, length(placeholder))).trim()).toBe(`${value.length}`);
    await app.say(chat.threadId, `it is ${value}`);
    expect((await saidIn(chat.sessionFile)).slice(-2)).toEqual([
      ["user", `it is ${placeholder}`],
      ["assistant", `it is ${placeholder}`],
    ]);
    const todo = { action: "add", text: placeholder };
    expect(await calling(app, chat, "shared_todos", todo)).toStartWith(
      "Saved secrets are filled in only for commands (bash), and this shared_todos call holds the placeholder of ONE.",
    );

    // One saved while the chat runs, under the next server too.
    await pc.stop(first);
    const second = await pc.start();
    const next = appOn(second, pc.folder);
    await next.open({ threadId: chat.threadId });
    const stores = second.client.port(SecretStore);
    const later = "made-up-value-0002-later";
    const two = await stores.add({ name: "TWO", value: later });
    await until(
      async () =>
        (await answerTo(next, chat, length(two.placeholder))).trim() === `${later.length}`,
      10_000,
    );
    await stores.remove({ name: "ONE" });
    let answer = "";
    await until(async () => {
      answer = await answerTo(next, chat, `run printf %s '${placeholder}'`);
      return answer !== placeholder;
    }, 10_000);
    expect(answer).toStartWith("This uses the secret ONE, which has been removed");
    const kept = await Bun.file(chat.sessionFile).text();
    expect(kept).toContain(placeholder as string);
    for (const each of [value, later]) expect(kept).not.toContain(each);
  },
  TEST_MS,
);

test(
  "it remembers what omp's chats do: with its first message, by its tools, and the same after a restart",
  async () => {
    const pc = await computer();
    memory = memoryServer([{ text: "Likes tea", mentioned_at: "2026-01-02" }]);
    await mkdir(join(pc.folder, ".git"));
    await Bun.write(
      join(pc.agentDir, "config.yml"),
      `memory: { backend: hindsight }\nhindsight: { apiUrl: "${memory.url}", retainMode: last-turn }\n`,
    );
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const chat = await app.openNew();
    expect(await answerTo(app, chat, "told long-term")).toStartWith("You have a long-term memory");
    const recalled = await answerTo(app, chat, "recalled");
    expect(recalled).toMatch(/^<memories>\n.+\n\n- Likes tea \(2026-01-02\)\n<\/memories>$/);
    expect(memory.asked.map(({ path, body }) => [path, body.query, body.tags])).toEqual([
      ["/v1/default/banks/omp/memories/recall", "told long-term", ["project:workspace"]],
    ]);
    expect(await calling(app, chat, "recall", { query: "drinks" })).toContain("- Likes tea");
    // Nobody said it, and no app shows it.
    const kept = (await Bun.file(chat.sessionFile).text())
      .split("\n")
      .find((line) => line.includes("<memories>"));
    expect(JSON.parse(kept ?? "")).toMatchObject({ type: "custom_message", display: false });

    await pc.stop(first);
    await crash(pc.folder);
    memory.says(503);
    const next = appOn(await pc.start(), pc.folder);
    await next.open({ threadId: chat.threadId });
    expect(await answerTo(next, chat, "recalled")).toBe(recalled);
    expect(await calling(next, chat, "recall", { query: "drinks" })).toContain(
      "The memory server refused that (503)",
    );
    // Another chat goes on without.
    const other = await next.openNew();
    expect(await answerTo(next, other, "recalled")).toBe("recalled");
    // The third turn of the first chat was stored, with those before it.
    expect(memory.stored()[0]?.content).toContain("[role: user]");
  },
  TEST_MS,
);
