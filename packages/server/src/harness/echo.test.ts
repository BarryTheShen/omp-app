/**
 * Chats of a harness other than omp, as an app sees them: a whole server with the echo (`test/harness-echo/`), on a
 * computer where omp cannot run. One beside a real omp's: `test/e2e/d2-detached-hosts.test.ts`.
 */
import { afterEach, test as everywhere, expect } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AddTaskArgs,
  AgentsPort,
  type AppFailure,
  type ChatOpenResult,
  ChatSessionPort,
  FolderPath,
  type OpenThreadArgs,
  SessionFileStore,
  TasksPort,
  ThreadId,
  type UsageRule,
  WakeUpsPort,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import type { ChatHostMethod, ChatHostMethodMap } from "@omp-app/contracts/chat-host";
import { scout } from "../../test/e2e/agents-rig";
import { crash, endServers, type RunningServer, setup, until } from "../../test/e2e/whole-server";
import { ECHO_METHODS } from "../../test/harness-echo/echo";
import { echoHarness } from "../../test/harness-echo/harness";
import { runMaintenance } from "../launcher/maintenance-cli";

// The echo's program runs as the server's own chats do on Linux: in a session of its own, looked after in `/proc`.
const test = everywhere.skipIf(process.platform !== "linux");

const TEST_MS = 60_000;
afterEach(endServers, TEST_MS);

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
    expect(await refusal(ask(threadId, "compact", {}))).toEqual(refused);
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

    const said = async () =>
      (await Bun.file(sessionFile).text())
        .split("\n")
        .flatMap((line) => (line === "" ? [] : [JSON.parse(line)]))
        .flatMap(({ message }) => (message ? [[message.role, message.content[0].text]] : []));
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
