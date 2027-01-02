/** A pi chat as an app has it: a whole server with pi as a harness beside no omp (as `src/harness/echo.test.ts`). */
import { afterEach, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AgentsPort,
  type AppFailure,
  BroadcastsPort,
  ChatSessionPort,
  FolderPath,
  GoOnPort,
  McpCommandsPort,
  McpConfigPort,
  PasteFileStore,
  PersistentChatsPort,
  RunningChatsPort,
  SecretStore,
  TasksPort,
  WakeUpsPort,
  WorkThreadsPort,
  withAttached,
  YourYesPort,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { isHostToolCall, noModelOf, signedOutOf } from "@omp-app/contracts/chat-host";
import { PI_METHODS } from "../../src/harness/pi/about";
import { piHarness } from "../../src/harness/pi/harness";
import { runMaintenance } from "../../src/launcher/maintenance-cli";
import { scout } from "../e2e/agents-rig";
import { crash, type RunningServer, setup, signal, until } from "../e2e/whole-server";
import { appOn, computer, endAll, TEST_MS } from "./app";
import { webServer } from "./mcp-web";
import { isSummary } from "./model";
import { entriesOf, test } from "./rig";

afterEach(endAll, TEST_MS);

const refusal = (call: Promise<unknown>) =>
  call.then(
    () => ({ code: "none", message: "it was taken" }),
    (failure: AppFailure) => failure.appError,
  );

test(
  "a chat gets its name from the cheapest model of its provider after its first answer, once, and not while it is paused",
  async () => {
    const pc = await computer(() => ({ text: "Beans first.", each: 50 }), {
      name: "The garden",
    });
    const app = appOn(await pc.start(), pc.folder);
    const { threadId } = await app.openNew();
    await app.request(threadId, "prompt", { text: "what do I plant" });
    await until(() => pc.model.asked.length === 1, 5_000);
    // The reply that is under way ends; what would come next waits.
    await app.request(threadId, "pause", {});
    await Bun.sleep(500);
    expect(pc.model.named).toEqual([]);
    await app.request(threadId, "resume", {});
    await until(async () => (await app.listed())[0]?.title === "The garden", 10_000);
    expect(pc.model.named.map(({ body, lines }) => [body.model, lines])).toEqual([
      ["other", ["system", "user <user>\nwhat do I plant\n</user>"]],
    ]);
    await app.say(threadId, "and then");
    expect(pc.model.named).toHaveLength(1);
    // What names it is no part of the chat.
    expect(JSON.stringify(pc.model.asked)).not.toContain("The garden");
  },
  TEST_MS,
);

test(
  "no request of a chat has a saved secret's value, wherever it was; a command prints it, and it comes back hidden",
  async () => {
    const pc = await computer(
      ({ lines }) => {
        if (isSummary(lines)) return { text: "in short" };
        const last = lines.at(-1) ?? "";
        const [, name, args] = /^user (\w+) (\{.*\})$/s.exec(last) ?? [];
        if (name === undefined || args === undefined) return { text: `re: ${last}` };
        return { calls: [{ name, args: JSON.parse(args) }] };
      },
      { settings: { compaction: { keepRecentTokens: 1 } } },
    );
    const value = "made-up-value-0001";
    const later = "made-up-value-0002-later";
    await Bun.write(join(pc.agentDir, "AGENTS.md"), `The word is ${value}.`);
    await writeFile(join(pc.folder, "a.txt"), `first ${value} then ${later}`);
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const store = first.client.port(SecretStore);
    const { placeholder } = await store.add({ name: "ONE", value });
    const { threadId, sessionFile } = await app.openNew();
    const heard = await app.hear(threadId);
    const last = (): string => pc.model.asked.at(-1)?.lines.at(-1) ?? "";
    const call = (name: string, args: object) =>
      app.say(threadId, `${name} ${JSON.stringify(args)}`);
    await app.say(threadId, `it is ${value}`);
    expect(last()).toBe(`user it is ${placeholder}`);
    await call("bash", { command: `printf %s '${placeholder}' | wc -c; echo '${placeholder}'` });
    expect(last()).toBe(`tool ${value.length}\n${placeholder}\n`);
    await call("write", { path: "b.txt", content: placeholder });
    expect(last()).toStartWith("tool Saved secrets are filled in only for commands (bash)");
    expect(await Bun.file(join(pc.folder, "b.txt")).exists()).toBe(false);
    const typed = await app.request(threadId, "bash", { command: `echo ${value}` });
    expect(typed.output).toBe(`${placeholder}\n`);

    // What was said and read before it was saved is hidden from then on.
    await call("read", { path: "a.txt" });
    expect(last()).toContain(later);
    const asked = pc.model.asked.length;
    const two = await store.add({ name: "TWO", value: later });
    await until(async () => {
      await app.say(threadId, "and now");
      return JSON.stringify(pc.model.asked.at(-1)?.lines).includes(two.placeholder as string);
    }, 10_000);
    await app.request(threadId, "compact", {});
    await app.say(threadId, "after it");
    expect(JSON.stringify(pc.model.asked.at(-1)?.body)).not.toContain(later);
    expect(pc.model.asked.slice(asked).some(({ lines }) => isSummary(lines))).toBe(true);

    const everything = JSON.stringify(pc.model.asked.map(({ body }) => body));
    expect(everything).toContain(`The word is ${placeholder}.`);
    expect(everything).not.toContain(value);
    expect(JSON.stringify(heard)).not.toContain(value);
    expect(await Bun.file(sessionFile).text()).not.toContain(value);
  },
  TEST_MS,
);

test(
  "a chat opens, answers, streams, uses a tool, is stopped, renamed and listed, and goes on under the next server",
  async () => {
    const pc = await computer(({ lines }) => {
      const last = lines.at(-1) ?? "";
      if (last === "user read it")
        return { text: "I read.", calls: [{ name: "read", args: { path: "a.txt" } }] };
      if (last === "user long") return { text: "word ".repeat(500), each: 20 };
      return { text: `re: ${last}` };
    });
    await writeFile(join(pc.folder, "a.txt"), "what is in it");
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId, harness, methods, sessionFile } = await app.openNew();
    expect(harness).toBe("pi");
    expect([...methods].sort()).toEqual([...PI_METHODS].sort());
    const heard = await app.hear(threadId);
    await app.say(threadId, "hello");
    await app.say(threadId, "read it");
    const kinds = heard.map(({ type }) => type);
    for (const type of ["message_update", "tool_execution_start", "tool_execution_end"] as const)
      expect(kinds).toContain(type);
    // Stopped in the middle.
    await app.request(threadId, "prompt", { text: "long" });
    const from = heard.length;
    await until(() => heard.slice(from).some(({ type }) => type === "message_update"), 5_000);
    await app.request(threadId, "abort", {});
    expect((await entriesOf(sessionFile)).at(-1).message.stopReason).toBe("aborted");
    // A message while it works.
    await app.request(threadId, "prompt", { text: "long" });
    await app.request(threadId, "prompt", { text: "wait", streamingBehavior: "followUp" });
    const { queuedMessages } = await app.request(threadId, "get_state", {});
    expect(queuedMessages.followUp).toEqual(["wait"]);
    await app.request(threadId, "abort", {});
    await app.settled(threadId);
    expect(pc.model.asked.at(-1)?.lines.at(-1)).toBe("user wait");
    await app.request(threadId, "set_session_name", { name: "On pi" });
    const row = { id: threadId, harness: "pi", title: "On pi" };
    await until(async () => (await app.listed())[0]?.title === "On pi", 10_000);
    expect(await app.listed()).toMatchObject([row]);

    // The next server finds the program that runs on, then one that has none any more.
    const program = await pc.sockets("pi");
    expect(program).toHaveLength(1);
    await pc.stop(first);
    const second = await pc.start();
    const next = appOn(second, pc.folder);
    expect((await next.open({ threadId })).harness).toBe("pi");
    await next.say(threadId, "and again");
    // It is this server's own: it is not started anew, as an older one is once its chat rests.
    await Bun.sleep(1_000);
    expect(await pc.sockets("pi")).toEqual(program);
    await pc.stop(second);
    await crash(pc.folder);
    const last = appOn(await pc.start(), pc.folder);
    await last.open({ threadId });
    await last.say(threadId, "once more");
    const { lines = [] } = pc.model.asked.at(-1) ?? {};
    expect(lines.slice(0, 7)).toEqual([
      "system",
      "user hello",
      "assistant re: user hello",
      "user read it",
      "assistant I read. → read",
      "tool what is in it",
      "assistant re: tool what is in it",
    ]);
    expect(lines.slice(-3)).toEqual([
      "user and again",
      "assistant re: user and again",
      "user once more",
    ]);
  },
  TEST_MS,
);

test(
  "while its program stands still as the server starts anew, the chat gets no second one, and opens once it goes on",
  async () => {
    const pc = await computer(({ lines }) => ({ text: `re: ${lines.at(-1)}` }));
    const first = await pc.start();
    const before = appOn(first, pc.folder);
    const { threadId } = await before.openNew();
    await before.say(threadId, "hello");
    await signal(pc.folder, "SIGSTOP");
    await pc.stop(first);
    const app = appOn(await pc.start(), pc.folder);
    const refused = await app.open({ threadId }).then(
      () => undefined,
      (error: AppFailure) => error,
    );
    expect(refused?.appError).toMatchObject({
      code: "conflict",
      conflictReason: "held_elsewhere",
      message: expect.stringContaining("does not answer yet"),
    });
    await signal(pc.folder, "SIGCONT");
    const opens = () =>
      app.open({ threadId }).then(
        () => true,
        () => false,
      );
    await until(opens, 20_000);
    await app.say(threadId, "and now");
    expect(pc.model.asked.at(-1)?.lines).toEqual([
      "system",
      "user hello",
      "assistant re: user hello",
      "user and now",
    ]);
  },
  TEST_MS,
);

test(
  "a reply its program ends in the middle of is taken up by the next one, and what waited is sent after it",
  async () => {
    const pc = await computer(({ lines }) => ({
      text: lines.at(-1) === "user long" ? "word ".repeat(500) : "ok",
      each: 10,
    }));
    const app = appOn(await pc.start(), pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    await app.request(threadId, "prompt", { text: "long" });
    await app.request(threadId, "prompt", { text: "and this", streamingBehavior: "followUp" });
    await until(() => pc.model.asked.length === 1, 5_000);
    await crash(pc.folder);
    await until(() => pc.model.asked.at(-1)?.lines.at(-1) === "user and this", 20_000);
    expect(pc.model.asked.at(1)?.lines.at(-1)).toContain("ended in the middle of your reply");
    await until(
      async () => (await entriesOf(sessionFile)).at(-1).message?.role === "assistant",
      10_000,
    );
  },
  TEST_MS,
);

test(
  "a second device that joins in the middle of a reply gets the whole of it, in one piece",
  async () => {
    const text = Array.from({ length: 200 }, (_, at) => `word-${at}`).join(" ");
    const pc = await computer(() => ({ text, each: 5 }));
    const running = await pc.start();
    const app = appOn(running, pc.folder);
    const { threadId } = await app.openNew();
    await app.request(threadId, "prompt", { text: "go" });
    const other = appOn(pc.link(running), pc.folder);
    expect((await other.open({ threadId })).harness).toBe("pi");
    const heard = await other.hear(threadId);
    expect((await other.request(threadId, "get_state", {})).isStreaming).toBeTrue();
    await until(() => heard.some(({ type }) => type === "prompt_result"), 20_000);
    expect(JSON.stringify(heard)).toContain(`"text":"${text}"`);
  },
  TEST_MS,
);

test(
  "a page around the chat gives it a tool, also when its program is another; the tool goes with the page",
  async () => {
    const pc = await computer(({ lines }) =>
      lines.at(-1)?.startsWith("user read") === true
        ? { calls: [{ name: "read_page", args: {} }] }
        : { text: "ok" },
    );
    const running = await pc.start();
    const app = appOn(running, pc.folder);
    const { threadId } = await app.openNew();
    const { client } = pc.link(running);
    const page = client.port(ChatSessionPort);
    await page.open({ threadId, harnesses: true });
    const events = await client.subscribe(ChatSessionPort, "event", { scope: threadId });
    events.onEvent((payload) => {
      if (payload.kind !== "host_request" || !isHostToolCall(payload.request)) return;
      const answer = { content: [{ type: "text" as const, text: "what the page says" }] };
      void page.answer({ threadId, id: payload.request.id, answer });
    });
    const parameters = { type: "object", properties: {} };
    const params = { tools: [{ name: "read_page", description: "Reads the page.", parameters }] };
    const given = { threadId, method: "set_host_tools", params, registrationOwner: "it" } as const;
    expect(await page.request(given)).toEqual({ toolNames: ["read_page"] });
    await app.say(threadId, "read it");
    expect(pc.model.asked.at(-1)?.lines.at(-1)).toBe("tool what the page says");
    await crash(pc.folder);
    const state = () => app.request(threadId, "get_state", {});
    await until(async () => (await refusal(state())).code === "none", 10_000);
    await app.say(threadId, "read it again");
    expect(pc.model.asked.at(-1)?.lines.at(-1)).toBe("tool what the page says");
    client.dispose();
    await until(async () => {
      await app.say(threadId, "and now");
      const { tools = [] } = pc.model.asked.at(-1)?.body ?? {};
      return !tools.some((tool) => tool.function.name === "read_page");
    }, 10_000);
  },
  TEST_MS,
);

test(
  "what its program lacks is refused in words, and its chats are paused with all",
  async () => {
    const pc = await computer(() => ({ text: "ok" }));
    const app = appOn(await pc.start(), pc.folder);
    const { threadId } = await app.openNew();
    await app.say(threadId, "hello");
    expect(await app.request(threadId, "goal", { op: "get" })).toEqual({ goal: null, state: null });
    expect(await refusal(app.request(threadId, "goal", { op: "drop" }))).toMatchObject({
      message: "This chat cannot do that.",
    });
    expect(await app.chats.pauseAll({ paused: true })).toEqual({ chats: 1 });
    const { length } = pc.model.asked;
    await app.request(threadId, "prompt", { text: "held" });
    await Bun.sleep(500);
    expect(pc.model.asked.length).toBe(length);
    await app.chats.pauseAll({ paused: false });
    await app.settled(threadId);
    expect(pc.model.asked.at(-1)?.lines.at(-1)).toBe("user held");
  },
  TEST_MS,
);

test(
  "it stands among the running chats as it works, and a message to all reaches it",
  async () => {
    const pc = await computer(({ lines }) =>
      lines.at(-1) === "user long" ? { text: "word ".repeat(300), each: 10 } : { text: "ok" },
    );
    const { client } = await pc.start();
    const app = appOn({ client } as RunningServer, pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    await app.request(threadId, "prompt", { text: "long" });
    const running = client.port(RunningChatsPort);
    await until(
      async () => (await running.list({})).chats.some(({ state }) => state === "working"),
      5_000,
    );
    expect((await running.list({})).chats).toMatchObject([{ threadId, sessionFile }]);
    await client.port(BroadcastsPort).send({
      text: "The power goes at noon.",
      to: { agents: true, chats: true },
      hours: null,
      zone: "Europe/Berlin",
      call: "one",
    });
    const heard = () =>
      pc.model.asked.some(({ lines }) => lines.at(-1)?.includes("The power goes at noon."));
    await until(heard, 10_000);
    await app.settled(threadId);
    await running.stop({ threadId });
    expect((await running.list({})).chats).toEqual([]);
  },
  TEST_MS,
);

test(
  "its agent reads another chat by the address that comes with its name, one of pi's and one of omp's",
  async () => {
    const pc = await computer(({ lines }) => {
      const last = lines.at(-1) ?? "";
      const [, path] = /^user look at (\S+)$/.exec(last) ?? [];
      return path === undefined
        ? { text: `re: ${last}` }
        : { calls: [{ name: "read", args: { path } }] };
    });
    const app = appOn(await pc.start(), pc.folder);
    const other = await app.openNew();
    await app.say(other.threadId, "beans or peas");
    await app.say(other.threadId, "peas then");
    const { threadId } = await app.openNew();
    /** What the agent gets for an address. */
    const read = async (address: string) => {
      const from = pc.model.asked.length;
      await app.say(threadId, `look at ${address}`);
      return pc.model.asked[from + 1]?.lines.at(-1) ?? "";
    };
    const last = await read(`session://${other.threadId}?turns=-1`);
    expect(last).toStartWith(`tool Chat ${other.threadId}, turn 2 of 2`);
    expect(last).toContain("The user, 20");
    expect(last).toContain("  peas then");
    expect(last).toContain("  re: user peas then");
    expect(last).not.toContain("beans");
    expect(await read(`session://${other.threadId}`)).toContain("beans or peas");

    const omps = "01b00000-0000-7000-8000-000000000001";
    const folder = join(pc.agentDir, "sessions", "-work");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, `2026-12-30T08-00-00-000Z_${omps}.jsonl`),
      [
        { type: "session", version: 3, id: omps, timestamp: "2026-12-30T08:00:00Z", cwd: "/work" },
        {
          type: "message",
          id: "a",
          parentId: null,
          timestamp: "2026-12-30T08:00:00Z",
          message: { role: "user", content: [{ type: "text", text: "said in omp" }] },
        },
      ]
        .map((row) => `${JSON.stringify(row)}\n`)
        .join(""),
    );
    expect(await read(`session://${omps}?turns=-5,-1`)).toContain("said in omp");
    expect(await read("session://01c")).toContain("no chat with the id 01c");
  },
  TEST_MS,
);

test(
  "its agent has the app's own tools and is told what every chat is, also by the next program",
  async () => {
    const reads = /`(\/.*\/a list\.txt)`/;
    const pc = await computer(({ lines }) => {
      const last = lines.at(-1) ?? "";
      if (last === "user open one")
        return {
          calls: [{ name: "thread_open", args: { title: "The tap", kind: "bug", text: "Drips." } }],
        };
      const [, path] = reads.exec(last) ?? [];
      if (path !== undefined && last.startsWith("user"))
        return { calls: [{ name: "read", args: { path } }] };
      return { text: `re: ${last}` };
    });
    const first = await pc.start();
    await first.client.port(YourYesPort).save({ lines: ["Selling the boat"] });
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    await app.say(threadId, "open one");
    const threads = first.client.port(WorkThreadsPort);
    const [opened] = (await threads.list({})).threads;
    expect(opened).toMatchObject({ title: "The tap", kind: "bug", owner: threadId });
    expect(pc.model.asked.at(-1)?.lines.at(-1)).toStartWith("tool Opened thread ");

    // A file sent in a thread is named by its path: `read` knows no other address.
    const { folder } = await first.client.port(PasteFileStore).folder({ threadId });
    await writeFile(join(folder, "a list.txt"), "bread and butter");
    await threads.message({
      id: opened?.id as never,
      text: withAttached("What is on it?", [{ name: "a list.txt", size: "16 B" }]),
      images: [],
    });
    const lastSaid = () => pc.model.asked.at(-1)?.lines.at(-1);
    await until(() => lastSaid() === "tool bread and butter", 20_000);
    await app.settled(threadId);

    await pc.stop(first);
    await crash(pc.folder);
    const next = appOn(await pc.start(), pc.folder);
    await next.open({ threadId });
    await next.say(threadId, "and now");
    const [before, after] = [pc.model.asked[0], pc.model.asked.at(-1)].map((asked) => ({
      told: JSON.stringify(asked?.body.messages[0]?.content),
      tools: asked?.body.tools?.map(({ function: { name } }) => name),
    }));
    expect(before?.told).toMatch(/You are a coding agent.*app-notice.*Selling the boat/);
    for (const name of ["thread_open", "thread_read", "shared_todos", "broadcast"])
      expect(before?.tools).toContain(name);
    expect(after).toEqual(before as typeof after);
    expect(pc.model.asked.at(-1)?.lines.join("\n")).not.toContain("local://a list");
  },
  TEST_MS,
);

test(
  "it has the person's MCP servers: turned off in Settings, cut off by a restart of the server, and signed in to from the chat",
  async () => {
    const web = webServer();
    // The model calls a tool it has been given, and searches for one it has not.
    const pc = await computer((asked) => {
      const said = asked.lines.at(-1) ?? "";
      const [, tool = "", word = ""] = /^user use (\S+) ?(\S*)/.exec(said) ?? [];
      const declared = JSON.stringify(asked.body.tools).match(
        new RegExp(`mcp__\\w+_${tool}(?=")`),
      )?.[0];
      if (tool !== "" && declared !== undefined)
        return { calls: [{ name: declared, args: { word: "tree" } }] };
      if (tool !== "")
        return { calls: [{ name: "tool_search", args: { query: `${tool} ${word}` } }] };
      const found = /^tool Loaded[\s\S]*?- (mcp__\S+?):/.exec(said)?.[1];
      if (found !== undefined) return { calls: [{ name: found, args: { word: "tree" } }] };
      return { text: said };
    });
    const mcpServers = {
      words: {
        type: "stdio",
        command: process.execPath,
        args: [join(import.meta.dir, "mcp-server.ts")],
      },
      web: { type: "http", url: web.url },
    };
    await writeFile(join(pc.agentDir, "mcp.json"), JSON.stringify({ mcpServers }));
    // No daemon of omp's: the servers are the process's own.
    await writeFile(join(pc.agentDir, "config.yml"), "mcp:\n  shared: false\n");
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    const heard = await app.hear(threadId);
    const answered = () => pc.model.asked.at(-1)?.lines.at(-1);
    await app.say(threadId, "use say Says");
    expect(answered()).toBe("tool said tree");

    // The sign-in, from the chat.
    const notice = heard.find(({ type }) => type === "notice");
    expect(signedOutOf(notice?.type === "notice" ? notice.message : "")).toMatchObject({
      name: "web",
      mcp: true,
    });
    const signIn = app.request(threadId, "mcp_reauth", { name: "web" });
    const page = () => heard.find((event) => event.type === "ui_open_url");
    await until(() => page() !== undefined, 10_000);
    const opened = page();
    await fetch(opened?.type === "ui_open_url" ? opened.url : "");
    expect(await signIn).toEqual({ name: "web", status: "connected", cancelled: false });
    await app.say(threadId, "use ask Asks");
    expect(answered()).toBe("tool asked tree");
    const live = first.client.port(McpCommandsPort);
    const states = async () =>
      (await live.servers({ threadId })).servers.map(({ name, status }) => [name, status]);
    expect(await states()).toEqual([
      ["web", "ready"],
      ["words", "ready"],
    ]);

    const tried = {
      operation: "test",
      operationId: "1",
      threadId,
      name: "web",
      scope: "user",
    } as const;
    expect((await live.action(tried)).message).toBe("Connected to the MCP server. 1 tool found.");

    // omp's command for them never goes to the model.
    await expect(app.request(threadId, "prompt", { text: "/mcp list" })).rejects.toThrow(
      "Settings",
    );

    // Turned off and on again.
    const folder = FolderPath.parse(pc.folder);
    const turn = (enabled: boolean) =>
      first.client
        .port(McpConfigPort)
        .setEnabled({ folder, scope: "user", name: "words", enabled });
    const instructions = () => JSON.stringify(pc.model.asked.at(-1)?.body.messages);
    const found = async () => {
      await app.say(threadId, "use say Says");
      return answered() === "tool said tree";
    };
    await turn(false);
    // Nobody asked the servers' process: the news reaches the chat by itself.
    await until(async () => !(await found()), 10_000);
    expect(await states()).toEqual([["web", "ready"]]);
    await turn(true);
    await until(found, 10_000);
    expect(instructions()).toContain("- web");

    // The server goes in a call, and the next one starts the servers anew.
    await app.request(threadId, "prompt", { text: "use wait Waits" });
    const inCall = () =>
      heard.some(
        (event) => event.type === "tool_execution_start" && event.toolName === "mcp__words_wait",
      );
    await until(inCall, 10_000);
    await pc.stop(first);
    const next = appOn(await pc.start(), pc.folder);
    await next.open({ threadId });
    await next.settled(threadId);
    expect(answered()).toContain("The app started anew during this call.");
    await next.say(threadId, "use say Says");
    expect(answered()).toBe("tool said tree");
    // Nothing of a server's in what the chat's program had, or kept.
    expect(JSON.stringify(heard)).not.toContain("made-access");
    web.close();
  },
  TEST_MS,
);

test(
  "gone on with in a new chat, that one knows what it was about, and has its name, its mark, its thread and what waited",
  async () => {
    const { promise: over, resolve: end } = Promise.withResolvers<void>();
    const pc = await computer(
      async ({ lines }) => {
        const last = lines.at(-1) ?? "";
        if (last.includes("<summary-for-another-chat>"))
          return { text: "## Goal\nBeans along the wall" };
        if (last === "user open one")
          return {
            calls: [
              { name: "thread_open", args: { title: "The tap", kind: "bug", text: "Drips." } },
            ],
          };
        if (last === "user dig") await over;
        return { text: `re: ${last.slice(0, 40)}` };
      },
      { name: "The garden" },
    );
    const server = await pc.start();
    const app = appOn(server, pc.folder);
    const goOn = server.client.port(GoOnPort);
    const marks = server.client.port(PersistentChatsPort);
    const { threadId: chat } = await app.openNew();
    await app.say(chat, "open one");
    await until(async () => (await app.listed())[0]?.displayTitle === "The garden", 5_000);
    await marks.set({ chat, persistent: true });
    await marks.takeRequests({ chat, requests: true });
    await marks.allow({ chat, toAll: true });
    const wakeUps = server.client.port(WakeUpsPort);
    const daily = { days: [1, 5], at: "09:00", zone: "Asia/Shanghai", text: "Look for snails." };
    await wakeUps.set({ id: "snails", chat, on: true, ...daily });
    await app.request(chat, "prompt", { text: "dig" });
    await app.request(chat, "prompt", { text: "and water it", streamingBehavior: "followUp" });
    expect(await goOn.look({ chat })).toEqual({
      threads: 1,
      requests: true,
      messages: 1,
      wakeUps: 1,
      working: true,
      jobs: 0,
      toAll: true,
    });

    const along = { threads: true, messages: true, wakeUps: true };
    const press = { id: "press", chat, harness: "pi", ...along };
    const [{ chat: next }, again] = await Promise.all([goOn.begin(press), goOn.begin(press)]);
    expect(again.chat).toBe(next);
    expect(next).not.toBe(chat);
    const said = (words: string) =>
      pc.model.asked.find(({ lines }) => lines.at(-1)?.includes(words));
    await until(() => said("user and water it") !== undefined, 20_000);
    const begun = said('app-notice source="earlier-chat"')?.lines.at(-1);
    expect(begun).toContain(`the chat "The garden" (${chat}), which runs on pi.`);
    expect(begun).toContain("  ## Goal\n  Beans along the wall");
    expect(begun).toContain("    open one");
    expect(begun).toContain('"The tap" (bug)');
    // It took the message up after that one, and knows both.
    expect(said("user and water it")?.lines.join("\n")).toContain("Beans along the wall");

    const { threads } = await server.client.port(WorkThreadsPort).list({});
    expect(threads.map(({ owner }) => owner)).toEqual([next]);
    expect((await wakeUps.list({})).wakeUps).toMatchObject([{ chat: next, on: true, ...daily }]);
    const { chats } = await marks.list({});
    expect(
      chats.map(({ chat, harness, requests, toAll }) => [chat, harness, requests, toAll]),
    ).toEqual([
      [chat, "pi", false, true],
      [next, "pi", true, false],
    ]);
    expect((await app.listed()).map(({ displayTitle }) => displayTitle)).toEqual([
      "The garden",
      "The garden",
    ]);
    // The first goes on with what it was doing, and says in a line where its work goes on.
    end();
    await app.settled(chat);
    const { queuedMessages, sessionFile } = await app.request(chat, "get_state", {});
    expect(queuedMessages.followUp).toEqual([]);
    const left = (await entriesOf(sessionFile as string)).filter(({ details }) =>
      details?.source?.startsWith("later"),
    );
    expect(left.map(({ content }) => content.includes(next))).toEqual([true]);
    await app.say(chat, "and you?");
    const told = said("user and you?")?.lines.join("\n");
    expect(told).toContain(`in a new one, "The garden" (${next}), which runs on pi.`);
    expect(told).not.toContain("summary-for-another-chat");
    expect(await refusal(app.request(chat, "sum_up_for_another", {}))).toMatchObject({
      code: "permission",
    });
  },
  TEST_MS,
);

test(
  "deleted, it takes what its jobs wrote with it",
  async () => {
    const pc = await computer(
      ({ lines }) =>
        lines.at(-1) === "user go"
          ? {
              calls: [
                { name: "bg_run", args: { name: "dry", command: "echo dry", isAgent: false } },
              ],
            }
          : { text: "done" },
      { plugins: ["background"] },
    );
    const app = appOn(await pc.start(), pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    await app.say(threadId, "go");
    const beside = sessionFile.slice(0, -".jsonl".length);
    expect(existsSync(join(beside, "jobs"))).toBeTrue();
    await app.delete(sessionFile);
    expect([sessionFile, beside].filter(existsSync)).toEqual([]);
    expect(await app.listed()).toEqual([]);
  },
  TEST_MS,
);

test(
  "the app's own server has it beside omp, and a chat on it says that nobody is signed in",
  async () => {
    // As a person starts it: no test says which harnesses there are.
    const pc = await setup("60000", {}, { omp: false });
    const server = await pc.start();
    const app = appOn(server, pc.folder);
    // One for a sign-in from Settings beside it, which nobody sees and nothing is left of.
    const own = await app.open({
      folderPath: FolderPath.parse(pc.folder),
      start: "new",
      harness: "pi",
      apart: true,
    });
    const { threadId, harness, sessionFile } = await app.openNew();
    expect(harness).toBe("pi");
    const running = await server.client.port(RunningChatsPort).list({});
    expect(running.chats.map((chat) => chat.threadId)).toEqual([threadId]);
    await app.chats.close({ threadId: own.threadId });
    // It says so as it opens, too.
    const said: string[] = [];
    await server.client.subscribe(ChatSessionPort, "event", {
      scope: threadId,
      afterSeq: 0,
      onEvent: (payload) => {
        if (payload.kind === "event" && payload.event.type === "notice")
          said.push(payload.event.message);
      },
    });
    await until(() => said.some((text) => noModelOf(text) !== null), 5_000);
    await app.say(threadId, "hello");
    expect(existsSync(own.sessionFile)).toBeFalse();
    expect((await entriesOf(sessionFile)).at(-1).message.errorMessage).toStartWith(
      "No model is set up yet. Sign in to a provider under Settings → Providers → Sign-in for pi",
    );
  },
  TEST_MS,
);

test(
  "a program that does not start, or is another pi, is said in one sentence, and asked again the next time",
  async () => {
    const heard: string[] = [];
    const at = await computer(() => ({ text: "ok" }));
    const program = join(at.folder, "pi.sh");
    const harness = piHarness({
      appDataDir: at.appDataDir,
      homeDir: at.folder,
      command: ["sh", program],
      onProblem: (reason) => heard.push(reason),
    });
    const sentence = "pi, the program this chat runs on, does not start on this computer.";
    expect(await harness.problem()).toBe(sentence);
    await writeFile(program, "echo omp/19.8.14");
    expect(await harness.problem()).toBe(sentence);
    await writeFile(program, `echo pi/${harness.program.version}`);
    expect(await harness.problem()).toBeNull();
    expect(heard).toEqual([
      expect.stringContaining("No such file"),
      expect.stringContaining("omp/19.8.14"),
    ]);

    const pc = await computer(() => ({ text: "ok" }), {
      command: ["sh", join(at.folder, "no.sh")],
    });
    const app = appOn(await pc.start(), pc.folder);
    expect(await refusal(app.openNew())).toMatchObject({ code: "unavailable", message: sentence });
  },
  TEST_MS,
);

test(
  "a version of the app without pi says so and leaves the chat be: what waits for it goes once pi is back",
  async () => {
    const pc = await computer(({ lines }) => ({ text: `re: ${lines.at(-1)}` }));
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
    expect(await back.listed()).toEqual([]);
    const queue = older.client.port(TasksPort);
    const target = { kind: "chat", threadId } as const;
    await queue.add({ text: "go on", target, when: { kind: "free" } });
    await until(
      async () => (await queue.list({})).tasks[0]?.problem?.startsWith(words) === true,
      10_000,
    );
    expect(await Bun.file(sessionFile).text()).toBe(asLeft);
    await pc.stop(older);

    await pc.start();
    await until(() => pc.model.asked.at(-1)?.lines.at(-1) === "user go on", 20_000);
  },
  TEST_MS,
);

test(
  "a reply cut off as the computer was started again goes on by itself, with what waits behind it",
  async () => {
    const wait = { command: "while [ ! -e go ]; do sleep 0.1; done; echo it went" };
    const pc = await computer(({ lines }) => {
      const last = lines.at(-1) ?? "";
      return last.startsWith("user wait")
        ? { calls: [{ name: "bash", args: wait }] }
        : { text: `re: ${last}` };
    });
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const alone = await app.openNew();
    const busy = await app.openNew();
    await app.request(alone.threadId, "prompt", { text: "wait alone" });
    await app.request(busy.threadId, "prompt", { text: "wait busy" });
    await until(() => pc.model.asked.length === 2, 10_000);
    await app.request(busy.threadId, "prompt", {
      text: "then a pear",
      streamingBehavior: "followUp",
    });
    const kept = (threadId: string): Promise<string> =>
      Bun.file(join(pc.appDataDir, "waiting-messages", `${threadId}.json`))
        .text()
        .catch(() => "");
    await until(async () => (await kept(busy.threadId)).includes("then a pear"), 5_000);
    expect(await kept(alone.threadId)).not.toBe("");

    // As it goes down in good order: every program is asked to end, all at once.
    await Promise.all([crash(pc.folder, "SIGTERM"), pc.stop(first)]);
    await crash(pc.folder);
    await Bun.write(join(pc.folder, "go"), "");
    await pc.start();
    // Nobody opened them: each hears of it once, and then what waited.
    const said = () => pc.model.asked.slice(2).map(({ lines }) => lines.at(-1) ?? "");
    await until(() => said().length === 3, 20_000);
    expect(said().filter((line) => line.includes("in the middle of your reply"))).toHaveLength(2);
    expect(said()).toContain("user then a pear");
    for (const { threadId } of [alone, busy])
      await until(async () => (await kept(threadId)) === "", 10_000);
    expect(said()).toHaveLength(3);
  },
  TEST_MS,
);

test(
  "a new chat's first message, which waits as the chat is paused, is there after the computer was started again",
  async () => {
    const pc = await computer(({ lines }) => ({ text: `re: ${lines.at(-1)}` }));
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    await app.request(threadId, "pause", {});
    await app.request(threadId, "prompt", { text: "a first plum" });
    await until(
      () => existsSync(join(pc.appDataDir, "waiting-messages", `${threadId}.json`)),
      10_000,
    );
    await pc.stop(first);
    await crash(pc.folder);

    const back = appOn(await pc.start(), pc.folder);
    await back.open({ threadId });
    expect(await back.request(threadId, "get_state", {})).toMatchObject({
      queuedMessages: { steering: ["a first plum"] },
    });
    expect(pc.model.asked).toEqual([]);
    await back.request(threadId, "resume", {});
    await until(() => pc.model.asked.at(-1)?.lines.at(-1) === "user a first plum", 20_000);
  },
  TEST_MS,
);

test(
  "a reply that its program finished while the server was away is not taken up again",
  async () => {
    const pc = await computer(({ lines }) =>
      lines.at(-1) === "user wait"
        ? { calls: [{ name: "bash", args: { command: "while [ ! -e go ]; do sleep 0.1; done" } }] }
        : { text: "All done." },
    );
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    await app.request(threadId, "prompt", { text: "wait" });
    const kept = () => existsSync(join(pc.appDataDir, "waiting-messages", `${threadId}.json`));
    await until(kept, 10_000);
    await until(() => pc.model.asked.length === 1, 10_000);
    await pc.stop(first);
    await Bun.write(join(pc.folder, "go"), "");
    await until(async () => (await Bun.file(sessionFile).text()).includes("All done."), 20_000);
    await crash(pc.folder);
    await pc.start();
    await until(() => !kept(), 20_000);
    await Bun.sleep(1_000);
    expect(pc.model.asked).toHaveLength(2);
  },
  TEST_MS,
);

test(
  "what is omp's alone passes it by: an update of omp, a pause of omp's accounts and the wall of agents",
  async () => {
    const pc = await computer(() => ({ text: "ok" }));
    const running = await pc.start();
    const app = appOn(running, pc.folder);
    const { threadId } = await app.openNew();
    await app.say(threadId, "hello");
    const link = { origin: new URL(running.server.url).origin, token: running.server.token };
    expect(await runMaintenance({ action: "status" }, link)).toMatchObject({ chats: [] });
    expect(await runMaintenance({ action: "pause" }, link)).toEqual({ paused: 0 });
    await app.say(threadId, "and again");
    expect(pc.model.asked.at(-1)?.lines.at(-1)).toBe("user and again");

    expect(await app.chats.pauseProvider({ providerId: "fake", paused: true })).toEqual({
      chats: 0,
    });

    await running.client.port(AgentsPort).save({ agent: scout, revision: null });
    const home = FolderPath.parse(join(pc.appDataDir, "agents", scout.id, "home"));
    expect((await refusal(app.openNew(home))).message).toBe(
      "Scout works with omp only: start this chat in a folder of yours.",
    );
  },
  TEST_MS,
);

/** Calls the tool a message names ("call <tool> <its arguments>"), and answers anything else with its beginning. */
const asTold: Parameters<typeof computer>[0] = ({ lines }) => {
  const last = lines.at(-1) ?? "";
  const [, name, args] = /^user call (\w+) (.*)$/s.exec(last) ?? [];
  return name === undefined || args === undefined
    ? { text: `re: ${last.slice(0, 40)}` }
    : { calls: [{ name, args: JSON.parse(args) }] };
};

test(
  "a chat sets its own wake-ups, and one that was due while the server was off begins a turn, once and late",
  async () => {
    const DAY = 24 * 3_600_000;
    const pc = await computer(asTold);
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    const list = async (server: RunningServer) =>
      (await server.client.port(WakeUpsPort).list({})).wakeUps;
    const due = Math.floor(Date.now() / 60_000 - 120) * 60_000;
    const at = new Date(due).toISOString().slice(11, 16);
    const morning = { op: "set", at, zone: "UTC", text: "Look for new papers." };
    await app.say(threadId, `call wake_up ${JSON.stringify(morning)}`);
    expect(pc.model.asked.at(-1)?.lines.at(-1)).toStartWith(
      "tool Set: this chat is woken every day",
    );
    expect(await list(first)).toMatchObject([
      { chat: threadId, by: "chat", at, zone: "UTC", next: due + DAY, last: null },
    ]);

    await pc.stop(first);
    const file = join(pc.appDataDir, "wake-ups.json");
    const kept = (await Bun.file(file).json()) as { wakeUps: object[] };
    await Bun.write(
      file,
      JSON.stringify({ wakeUps: kept.wakeUps.map((each) => ({ ...each, seen: due - 3 * DAY })) }),
    );
    const next = await pc.start();
    const rung = () =>
      pc.model.asked.filter(({ lines }) => lines.at(-1)?.includes("This chat's wake-up for"));
    await until(() => rung().length > 0, 20_000);
    const said = rung()[0]?.lines.at(-1);
    expect(said).toContain("  Look for new papers.");
    expect(said).toContain("late; any that were due in between are left out.");
    await appOn(next, pc.folder).settled(threadId);
    expect(rung()).toHaveLength(1);
    await until(async () => (await list(next))[0]?.waits === false, 5_000);
    expect(await list(next)).toMatchObject([{ last: due, next: due + DAY, problem: null }]);
  },
  TEST_MS,
);

test(
  "what the app lacks goes to the chat that takes the requests, which builds only after the person's yes to its plan",
  async () => {
    const pc = await computer(asTold);
    const { client } = await pc.start();
    const app = appOn({ client } as RunningServer, pc.folder);
    const [{ threadId: builder }, { threadId: asker }] = [await app.openNew(), await app.openNew()];
    const marks = client.port(PersistentChatsPort);
    const threads = client.port(WorkThreadsPort);
    await marks.set({ chat: builder, persistent: true });
    await marks.takeRequests({ chat: builder, requests: true });
    const call = async (chat: typeof builder, tool: string, args: object): Promise<string> => {
      await app.say(chat, `call ${tool} ${JSON.stringify(args)}`);
      return (
        pc.model.asked.findLast(({ lines }) => lines.at(-1)?.startsWith("tool "))?.lines.at(-1) ??
        ""
      );
    };
    const heard = (words: string) =>
      until(() => pc.model.asked.some(({ lines }) => lines.at(-1)?.includes(words)), 20_000);

    const wants = { title: "Sort by age", kind: "feature", text: "No order yet.", request: true };
    expect(await call(asker, "thread_open", wants)).toContain("which builds the app");
    const [thread] = (await threads.list({})).threads;
    if (thread === undefined) throw new Error("no thread was opened");
    const { id } = thread;
    expect(thread).toMatchObject({ owner: builder, kind: "feature" });
    await heard("Before their yes build nothing");
    await app.settled(builder);

    const step = { id, text: "Done.", progress: { done: 1, total: 1 } };
    expect(await call(builder, "thread_update", step)).toContain("its plan comes first");
    const questions = [{ id: "plan", type: "decide", plan: true, question: "Build it?" }];
    await call(builder, "thread_ask", { id, questions });
    const ask = (await threads.read({ id })).entries.at(-1)?.id ?? "";
    const answer = { picked: ["Build it"], skipped: false };
    await threads.answer({ id, ask, questionId: "plan", answer });
    await heard("The user said yes: build it.");
    await app.settled(builder);
    await call(builder, "thread_update", step);
    expect((await threads.read({ id })).summary.progress).toMatchObject({ done: 1, total: 1 });
  },
  TEST_MS,
);
