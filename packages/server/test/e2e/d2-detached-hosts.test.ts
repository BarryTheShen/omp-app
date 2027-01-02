/**
 * D2 (`D2-hot-reload.md`, `D2-step1-plan.md`) through the whole server, on the fake model, with
 * `OMP_APP_DETACHED_HOSTS=1`: a chat's host outlives the server that started it; a server that starts attaches to it, so
 * a reply, a tool or a question under way at a restart goes on and reaches the new server whole, once; a host no server
 * comes back to hands its chat back after its wait, and `omp-app tui` takes it back at once. The test's own runtime
 * folder has no systemd bus, so hosts start in a session of their own, as on a machine without a user service manager.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  ChatSessionPort,
  FolderPath,
  PushPort,
  ThreadId,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { type MaintenanceStatus, runMaintenance } from "../../src/launcher/maintenance-cli";
import { echoHarness } from "../harness-echo/harness";
import {
  chatFiles,
  closeTerminals,
  SCRIPT,
  TERMINAL_CONFIG,
  TMUX,
  terminalOn,
} from "./tui-terminal";
import { endServers, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
const terminalTest = TMUX !== null && SCRIPT !== null ? realTest : test.skip;

afterEach(async () => {
  await closeTerminals();
  await endServers();
}, 90_000);

/** Whether a chat session event is the host's `prompt_result`: a turn ended. */
function isPromptResult(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || !("event" in payload)) return false;
  const event = payload.event;
  return (
    typeof event === "object" && event !== null && "type" in event && event.type === "prompt_result"
  );
}

/** The chat event inside a chat session event, if it carries one. */
function chatEventOf(payload: unknown): { type: string; [key: string]: unknown } | undefined {
  if (typeof payload !== "object" || payload === null || !("event" in payload)) return undefined;
  const event = payload.event;
  return typeof event === "object" && event !== null && "type" in event
    ? (event as { type: string })
    : undefined;
}

/** A message's text parts, joined. */
function textOf(message: unknown): string {
  const content = (message as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: { type?: string; text?: string }) =>
      part.type === "text" ? (part.text ?? "") : "",
    )
    .join("");
}

/** The text of each result of `toolName` in a chat's file, in order. */
async function toolResultsIn(sessionFile: string, toolName: string): Promise<string[]> {
  const results: string[] = [];
  for (const line of (await Bun.file(sessionFile).text()).split("\n")) {
    if (line.trim() === "") continue;
    const entry = JSON.parse(line) as {
      type?: string;
      message?: { role?: string; toolName?: string };
    };
    if (entry.type !== "message" || entry.message?.role !== "toolResult") continue;
    if (entry.message.toolName === toolName) results.push(textOf(entry.message));
  }
  return results;
}

describe("D2: hosts that outlive the server", () => {
  realTest(
    "a chat's host outlives its server, hands the chat back after its wait, and a new server continues the chat",
    async () => {
      const { folder, start, stop, sockets } = await setup("3000");

      // A chat and a turn on the first server.
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const events = await first.client.subscribe(ChatSessionPort, "event", {
        scope: opened.threadId,
      });
      const turn = new Promise<void>((done) =>
        events.onEvent((payload) => isPromptResult(payload) && done()),
      );
      await chat.request({
        threadId: opened.threadId,
        method: "prompt",
        params: { text: "hello" },
      });
      await turn;

      // The host is on a socket in this server's own folder.
      const [socket] = await sockets();
      expect(socket).toBeDefined();

      // The server stops: the host keeps running and still answers on its socket.
      await stop(first);
      const probe = await Bun.connect({
        unix: socket as string,
        socket: { data: () => undefined },
      });
      probe.end();

      // No server comes: the host hands the chat back and ends; its socket goes.
      await until(() => !existsSync(socket as string), 20_000);

      // A new server opens the chat and continues it.
      const second = await start();
      const again = second.client.port(ChatSessionPort);
      const reopened = await again.open({ threadId: ThreadId.parse(opened.threadId) });
      expect(reopened.threadId).toBe(opened.threadId);
      const moreEvents = await second.client.subscribe(ChatSessionPort, "event", {
        scope: opened.threadId,
      });
      const secondTurn = new Promise<void>((done) =>
        moreEvents.onEvent((payload) => isPromptResult(payload) && done()),
      );
      await again.request({
        threadId: opened.threadId,
        method: "prompt",
        params: { text: "again" },
      });
      await secondTurn;
      await again.close({ threadId: opened.threadId });
      second.client.dispose();
    },
    120_000,
  );

  realTest(
    "`omp-app maintenance open` opens a chat whose host handed it back from its file, and it stays up after the command; an id with no file is named as failed",
    async () => {
      const { folder, start, stop, sockets } = await setup("3000");
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const events = await first.client.subscribe(ChatSessionPort, "event", {
        scope: opened.threadId,
      });
      const turn = new Promise<void>((done) =>
        events.onEvent((payload) => isPromptResult(payload) && done()),
      );
      await chat.request({
        threadId: opened.threadId,
        method: "prompt",
        params: { text: "hello" },
      });
      await turn;
      const [socket] = await sockets();
      await stop(first);
      await until(() => !existsSync(socket as string), 20_000);

      // The new server runs no chat until the command opens it, as the update's switch does for a chat it found stopped.
      const second = await start();
      const hosts = second.client.port(ChatSessionPort);
      expect((await hosts.chatHosts({})).chats).toEqual([]);
      const neverWritten = ThreadId.parse("01a1d000-0000-7000-8000-000000000000");
      const result = await runMaintenance(
        { action: "open", threadIds: [ThreadId.parse(opened.threadId), neverWritten] },
        { origin: new URL(second.server.url).origin, token: second.server.token },
      );
      expect(result).toEqual({
        opened: [opened.threadId],
        failed: [{ threadId: neverWritten, message: expect.any(String) }],
      });
      // The command's connection has closed: the chat it opened still runs on this server.
      expect((await hosts.chatHosts({})).chats.map((each) => each.threadId)).toEqual([
        opened.threadId,
      ]);
      second.client.dispose();
    },
    120_000,
  );

  realTest(
    "a reply under way when the server restarts goes on in the same host and reaches the new server whole, once",
    async () => {
      const { folder, start, stop, sockets } = await setup("60000");

      // A long reply starts on the first server.
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const events = await first.client.subscribe(ChatSessionPort, "event", {
        scope: opened.threadId,
      });
      let streamed = 0;
      events.onEvent((payload) => {
        if (chatEventOf(payload)?.type === "message_update") streamed++;
      });
      await chat.request({
        threadId: opened.threadId,
        method: "prompt",
        params: { text: "stream_steady" },
      });
      await until(() => streamed > 20, 30_000);
      const before = await sockets();
      expect(before.length).toBe(1);

      // The server restarts in the middle of the reply.
      await stop(first);
      const second = await start();
      // The same host goes on: no other was started.
      expect(await sockets()).toEqual(before);

      const again = second.client.port(ChatSessionPort);
      const reopened = await again.open({ threadId: ThreadId.parse(opened.threadId) });
      const later = await second.client.subscribe(ChatSessionPort, "event", {
        scope: opened.threadId,
      });
      const finished: string[] = [];
      let ended = false;
      later.onEvent((payload) => {
        const event = chatEventOf(payload);
        if (
          event?.type === "message_end" &&
          (event.message as { role?: string }).role === "assistant"
        )
          finished.push(textOf(event.message));
        if (event?.type === "prompt_result") ended = true;
      });
      await until(() => ended, 120_000);

      // The reply is whole: its first line and its last.
      const reply = finished.at(-1) ?? "";
      expect(reply.startsWith("Steady line 0:")).toBe(true);
      expect(reply).toContain("Steady line 239:");
      // And the chat's file holds it once.
      const saved = await Bun.file(reopened.sessionFile).text();
      expect(saved.split("Steady line 239:").length - 1).toBe(1);
      await again.close({ threadId: opened.threadId });
      second.client.dispose();
    },
    240_000,
  );

  realTest(
    "a tool running when the server restarts finishes in the same host, and its result reaches the new server, once",
    async () => {
      const { folder, start, stop, sockets } = await setup("60000");
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const events = await first.client.subscribe(ChatSessionPort, "event", {
        scope: opened.threadId,
      });
      let running = false;
      events.onEvent((payload) => {
        if (chatEventOf(payload)?.type === "tool_execution_start") running = true;
      });
      await chat.request({
        threadId: opened.threadId,
        method: "prompt",
        params: { text: "slow_tool 12" },
      });
      await until(() => running, 60_000);
      const before = await sockets();

      // The server restarts while the command sleeps.
      await stop(first);
      const second = await start();
      expect(await sockets()).toEqual(before);
      const again = second.client.port(ChatSessionPort);
      const reopened = await again.open({ threadId: ThreadId.parse(opened.threadId) });
      const later = await second.client.subscribe(ChatSessionPort, "event", {
        scope: opened.threadId,
      });
      let results = 0;
      let ended = false;
      later.onEvent((payload) => {
        const event = chatEventOf(payload);
        if (event?.type === "tool_execution_end") results += 1;
        if (event?.type === "prompt_result") ended = true;
      });
      await until(() => ended, 120_000);

      // The command's end reached the new server (its output is read from the file, once it is opened), and the chat's file
      // holds the output once.
      expect(results).toBe(1);
      const saved = await toolResultsIn(reopened.sessionFile, "bash");
      expect(saved.filter((text) => text.includes("slow-tool-done")).length).toBe(1);
      await again.close({ threadId: opened.threadId });
      second.client.dispose();
    },
    240_000,
  );

  realTest(
    "a thread a chat opens for another one while the server is replaced reaches that chat, and is there once",
    async () => {
      const { folder, start, stop, sockets } = await setup("60000");
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const [asks, does] = [
        await chat.open({ folderPath: FolderPath.parse(folder), start: "new" }),
        await chat.open({ folderPath: FolderPath.parse(folder), start: "new" }),
      ];
      const events = await first.client.subscribe(ChatSessionPort, "event", {
        scope: asks.threadId,
      });
      let running = false;
      events.onEvent((payload) => {
        if (chatEventOf(payload)?.type === "tool_execution_start") running = true;
      });
      const wait = JSON.stringify({ command: "while [ ! -e go ]; do sleep 0.1; done" });
      const open = JSON.stringify({
        title: "Relay",
        kind: "task",
        text: "Look at the relay.",
        chat: does.threadId,
      });
      await chat.request({
        threadId: asks.threadId,
        method: "prompt",
        params: { text: `call_tools bash ${wait} then thread_open ${open}` },
      });
      await until(() => running, 60_000);

      // The chat calls while no server is there: the next one hears of it as soon as it has the chat, which is seconds
      // before it has made all its parts when another chat's host says nothing yet.
      await stop(first);
      const [socket = ""] = await sockets();
      const silent = Bun.listen({
        unix: join(dirname(socket), "silent.sock"),
        socket: { data: () => undefined },
      });
      await Bun.write(join(folder, "go"), "");
      const second = await start();
      const again = second.client.port(ChatSessionPort);
      const { sessionFile } = await again.open({ threadId: ThreadId.parse(asks.threadId) });
      let answers: string[] = [];
      await until(async () => {
        answers = await toolResultsIn(sessionFile, "thread_open").catch(() => []);
        return answers.length > 0;
      }, 60_000);
      silent.stop(true);
      expect(answers).toEqual([expect.stringContaining("it was told")]);
      const { threads } = await second.client.port(WorkThreadsPort).list({});
      expect(threads.map(({ title }) => title)).toEqual(["Relay"]);
      second.client.dispose();
    },
    240_000,
  );

  realTest(
    "a turn that ends while no server is there is pushed by the next one, also when its host has gone by then",
    async () => {
      const { folder, appDataDir, start, stop, sockets, requests } = await setup("3000");
      const pushed: { title: string; body: string }[] = [];
      const bark = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: async (request) => {
          const form = new URLSearchParams(await request.text());
          pushed.push({ title: form.get("title") ?? "", body: form.get("body") ?? "" });
          return Response.json({ code: 200 });
        },
      });
      const first = await start();
      await first.client
        .port(PushPort)
        .setBark({ server: `http://127.0.0.1:${bark.port}`, deviceKey: "abcdefgh" });
      const chat = first.client.port(ChatSessionPort);
      const work = async (go: string) => {
        const { threadId } = await chat.open({
          folderPath: FolderPath.parse(folder),
          start: "new",
        });
        const events = await first.client.subscribe(ChatSessionPort, "event", { scope: threadId });
        let running = false;
        events.onEvent((payload) => {
          if (chatEventOf(payload)?.type === "tool_execution_start") running = true;
        });
        const wait = JSON.stringify({ command: `while [ ! -e ${go} ]; do sleep 0.1; done` });
        const text = `call_tool bash ${wait}`;
        await chat.request({ threadId, method: "prompt", params: { text } });
        await until(() => running, 60_000);
      };
      await work("early");
      await work("late");

      // The first turn ends, and its host hands the chat back; the second goes on into the next server.
      await stop(first);
      await Bun.write(join(folder, "early"), "");
      await until(async () => (await sockets()).length === 1, 60_000);
      const second = await start();
      await until(() => pushed.length > 0, 30_000);
      expect(pushed.map(({ body }) => body)).toEqual(["Complete"]);
      await Bun.write(join(folder, "late"), "");
      await until(() => pushed.length > 1, 30_000);
      expect(pushed.map(({ body }) => body)).toEqual(["Complete", "Complete"]);
      await stop(second);
      expect(await Bun.file(join(appDataDir, "push-told.json")).json()).toEqual({
        waiting: [],
        working: [],
      });
      // Neither was cut off: no chat is told to go on.
      expect(await requests()).not.toContain("in the middle of your reply");
      bark.stop(true);
    },
    240_000,
  );

  realTest(
    "a question open when the server restarts is open on the new server, and its answer goes on",
    async () => {
      const { folder, start, stop, sockets } = await setup("60000");
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const threadId = ThreadId.parse(opened.threadId);
      const events = await first.client.subscribe(ChatSessionPort, "event", { scope: threadId });
      let asked: { method: string; params: unknown } | undefined;
      events.onEvent((payload) => {
        if (payload.kind === "host_request") asked = payload.request;
      });
      await chat.request({
        threadId,
        method: "prompt",
        params: { text: "Please ask_user which database to use." },
      });
      await until(() => asked !== undefined, 60_000);
      const before = await sockets();

      // The server restarts while the question waits for its answer.
      await stop(first);
      const second = await start();
      expect(await sockets()).toEqual(before);
      const again = second.client.port(ChatSessionPort);
      const reopened = await again.open({ threadId });
      const later = await second.client.subscribe(ChatSessionPort, "event", { scope: threadId });
      let ended = false;
      later.onEvent((payload) => {
        if (chatEventOf(payload)?.type === "prompt_result") ended = true;
      });

      // The same question is open on the new server; its answer reaches omp, and the turn goes on to its end.
      let open: Awaited<ReturnType<typeof again.openRequests>> = [];
      await until(async () => {
        open = await again.openRequests({ threadId });
        return open.length === 1;
      }, 30_000);
      const question = open[0]?.request;
      expect(question?.method).toBe("ui.select");
      const reAsked: unknown = { method: question?.method, params: question?.params };
      expect(reAsked).toEqual({ method: asked?.method, params: asked?.params });
      await again.answer({ threadId, id: question?.id as string, answer: { value: "Postgres" } });
      await until(() => ended, 60_000);
      const answers = await toolResultsIn(reopened.sessionFile, "ask");
      expect(answers.length).toBe(1);
      expect(answers[0]).toContain("Postgres");
      await again.close({ threadId });
      second.client.dispose();
    },
    240_000,
  );

  realTest(
    "two chats replying when the server restarts go on, each in its own host, and each reply is whole, once",
    async () => {
      const { folder, start, stop, sockets } = await setup("60000");
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const chats = await Promise.all(
        [0, 1].map(() => chat.open({ folderPath: FolderPath.parse(folder), start: "new" })),
      );
      const ids = chats.map((opened) => ThreadId.parse(opened.threadId));
      let streamed = 0;
      for (const threadId of ids) {
        const events = await first.client.subscribe(ChatSessionPort, "event", { scope: threadId });
        events.onEvent((payload) => {
          if (chatEventOf(payload)?.type === "message_update") streamed++;
        });
        await chat.request({ threadId, method: "prompt", params: { text: "stream_steady" } });
      }
      await until(() => streamed > 40, 30_000);
      const before = await sockets();
      expect(before.length).toBe(2);

      await stop(first);
      const second = await start();
      expect(await sockets()).toEqual(before);
      const again = second.client.port(ChatSessionPort);
      const ended = new Set<string>();
      for (const threadId of ids) {
        await again.open({ threadId });
        const later = await second.client.subscribe(ChatSessionPort, "event", { scope: threadId });
        later.onEvent((payload) => {
          if (chatEventOf(payload)?.type === "prompt_result") ended.add(threadId);
        });
      }
      await until(() => ended.size === 2, 150_000);
      for (const opened of chats) {
        const saved = await readFile(opened.sessionFile, "utf8");
        expect(saved.split("Steady line 0:").length - 1).toBe(1);
        expect(saved.split("Steady line 239:").length - 1).toBe(1);
      }
      second.client.dispose();
    },
    240_000,
  );

  realTest(
    "a chat of another harness goes on beside omp's when the server restarts, and an update of omp lists, holds and lets go on omp's alone",
    async () => {
      const { folder, start, stop, sockets } = await setup(
        "60000",
        {},
        { harnesses: (at) => [echoHarness(at)] },
      );
      const folderPath = FolderPath.parse(folder);
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const omps = await chat.open({ folderPath, start: "new" });
      const echo = await chat.open({ folderPath, start: "new", harness: "echo", harnesses: true });
      const words = Array.from({ length: 3_000 }, (_, at) => `word-${at}`).join(" ");
      for (const [{ threadId }, text] of [
        [omps, "stream_steady"],
        [echo, words],
      ] as const)
        await chat.request({ threadId, method: "prompt", params: { text } });
      const both = async () => [await sockets(), await sockets("echo")];
      const before = await both();
      expect(before.map(({ length }) => length)).toEqual([1, 1]);

      await stop(first);
      const second = await start();
      expect(await both()).toEqual(before);
      const again = second.client.port(ChatSessionPort);
      const stateOf = async ({ threadId }: { threadId: ThreadId }) =>
        (await again.request({ threadId, method: "get_state", params: {} })) as {
          isStreaming: boolean;
          isSettled: boolean;
          pausedAt?: number;
        };
      expect(await stateOf(omps)).toMatchObject({ isStreaming: true });
      expect(await stateOf(echo)).toMatchObject({ isStreaming: true });

      const link = { origin: new URL(second.server.url).origin, token: second.server.token };
      const { chats } = (await runMaintenance({ action: "status" }, link)) as MaintenanceStatus;
      const threadIds = chats.map(({ threadId }) => threadId);
      expect(threadIds).toEqual([omps.threadId]);
      expect(await runMaintenance({ action: "pause" }, link)).toEqual({ paused: 1 });
      expect((await stateOf(omps)).pausedAt).toBeNumber();
      expect((await stateOf(echo)).pausedAt).toBeUndefined();
      expect(await runMaintenance({ action: "resume", threadIds }, link)).toEqual({ resumed: 1 });

      // Each reply is whole, and once: the echo's stands beside the words it was sent.
      for (const [opened, text, times] of [
        [echo, words, 2],
        [omps, "Steady line 239:", 1],
      ] as const) {
        await until(async () => (await stateOf(opened)).isSettled, 150_000);
        const saved = await readFile(opened.sessionFile, "utf8");
        expect(saved.split(text).length - 1).toBe(times);
      }
      second.client.dispose();
    },
    240_000,
  );

  realTest(
    "a subagent running when the server restarts goes on, the new server lists it, and its result reaches the chat once",
    async () => {
      const { folder, start, stop } = await setup("60000");
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const threadId = ThreadId.parse(opened.threadId);
      const running = async (port: typeof chat) => {
        const { subagents } = (await port.request({
          threadId,
          method: "get_subagents",
          params: {},
        })) as { subagents: { status: string }[] };
        return subagents.some((subagent) => subagent.status === "running");
      };
      // omp's task tool answers at once; the subagent runs on in the chat's host, and its result comes back to the chat.
      await chat.request({
        threadId,
        method: "prompt",
        params: { text: "spawn_intent_subagent 20" },
      });
      await until(() => running(chat), 60_000);

      await stop(first);
      const second = await start();
      const again = second.client.port(ChatSessionPort);
      const reopened = await again.open({ threadId });
      expect(await running(again)).toBe(true);

      // Its result reaches the chat once, and the chat settles.
      const results = async () =>
        (await readFile(reopened.sessionFile, "utf8").catch(() => ""))
          .split("\n")
          .filter((line) => line.includes('"async-result"'));
      await until(async () => (await results()).length > 0, 120_000);
      await until(async () => {
        const state = (await again.request({ threadId, method: "get_state", params: {} })) as {
          isSettled: boolean;
        };
        return state.isSettled;
      }, 60_000);
      const saved = await results();
      expect(saved.length).toBe(1);
      expect(saved[0]).toContain("intent-child-done");
      second.client.dispose();
    },
    240_000,
  );

  terminalTest(
    "with the server stopped for good, omp-app tui takes the chat back at once, and omp writes to the chat itself",
    async () => {
      const { folder, env, agentDir, start, stop, sockets } = await setup("120000");
      await Bun.write(join(agentDir, "config.yml"), TERMINAL_CONFIG);
      const first = await start();
      const chat = first.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const threadId = ThreadId.parse(opened.threadId);
      const events = await first.client.subscribe(ChatSessionPort, "event", { scope: threadId });
      const turn = new Promise<void>((done) =>
        events.onEvent((payload) => isPromptResult(payload) && done()),
      );
      await chat.request({ threadId, method: "prompt", params: { text: "count_reply app-first" } });
      await turn;

      // The server stops for good; its host keeps the chat, for two minutes.
      await stop(first);
      expect((await sockets()).length).toBe(1);

      // The terminal takes it back at once, and omp opens the chat itself: the app's turn shows, the terminal's goes on.
      const terminal = await terminalOn({ folder, env }, Bun.env.OMP_APP_CHAT_HOST_BIN);
      terminal.open(["--resume", threadId]);
      await terminal.shows(/count-\d+ app-first/);
      expect(await terminal.printed()).toContain("Moving a chat from the app to the terminal");
      expect(await sockets()).toEqual([]);
      await terminal.type("count_reply terminal-second");
      await terminal.shows(/count-\d+ terminal-second/);

      // Both turns are in the chat's own file: no copy was made, as one is while the app holds the chat.
      const files = await chatFiles({ folder, env });
      expect([...files.keys()]).toEqual([threadId]);
      const written = await readFile(files.get(threadId) ?? "", "utf8");
      expect(written).toMatch(/count-\d+ app-first/);
      expect(written).toMatch(/count-\d+ terminal-second/);
    },
    240_000,
  );

  realTest(
    "a command a chat runs gets neither its host's socket nor the server's switches, so a server it starts cannot take the host's place",
    async () => {
      const { folder, start, sockets } = await setup("60000");
      const running = await start();
      const chat = running.client.port(ChatSessionPort);
      const opened = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const [socket] = await sockets();
      expect(socket).toBeDefined();
      const run = (await chat.request({
        threadId: opened.threadId,
        method: "bash",
        params: { command: 'printf "[%s|%s]" "$OMP_APP_HOST_SOCKET" "$OMP_APP_DETACHED_HOSTS"' },
      })) as { readonly output: string };
      expect(run.output).toContain("[|]");
      expect(existsSync(socket as string)).toBe(true);
      await chat.close({ threadId: opened.threadId });
    },
    120_000,
  );
});
