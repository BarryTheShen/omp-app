/**
 * Chats that wait for their usage limit while the server's computer is restarted (`src/ports/A0/usage-resume.ts`): their
 * omps are gone with the server, and the next one opens each and goes on with it. On real omp and the fake model, whose
 * `usage_limit_after_job` refuses the turn a job's result starts once.
 */
import { afterEach, expect, test } from "bun:test";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { ChatSessionPort, FolderPath, SessionFileStore, type ThreadId } from "@omp-app/contracts";
import { RESUME_AFTER_START_MS } from "../../src/ports/A0/usage-resume";
import { echoHarness, echoSignIn } from "../harness-echo/harness";
import { chatFiles } from "./tui-terminal";
import { crash, endServers, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

interface Kept {
  readonly version: number;
  readonly chats: Record<string, { readonly at: number; readonly folder: string }>;
  readonly paused: readonly string[];
}

realTest(
  "chats a usage limit stopped go on by themselves after the computer was restarted, but for one the reader had paused",
  async () => {
    const rig = await setup("60000");
    const folder = FolderPath.parse(rig.folder);
    const file = join(rig.appDataDir, "usage-resume.json");
    // Opened once: `Bun.file` goes by the length it saw at `exists()`, and cuts off a longer one put there meanwhile.
    const kept = async (): Promise<Kept> => {
      const text = await readFile(file, "utf8").catch(() => null);
      return text === null ? { version: 1, chats: {}, paused: [] } : JSON.parse(text);
    };

    const before = await rig.start();
    const chats = before.client.port(ChatSessionPort);
    const begun: ThreadId[] = [];
    for (const tag of ["one", "two", "paused"]) {
      const { threadId } = await chats.open({ folderPath: folder, start: "new" });
      begun.push(threadId);
      const text = `usage_limit_after_job ${tag}`;
      await chats.request({ threadId, method: "prompt", params: { text } });
    }
    await until(async () => Object.keys((await kept()).chats).length === begun.length, 60_000);
    const paused = begun[2] as ThreadId;
    await chats.request({ threadId: paused, method: "pause", params: {} });
    await until(async () => (await kept()).paused.length === 1, 10_000);

    await rig.stop(before);
    await crash(rig.folder);
    // It comes back once the limit is over.
    const marks = await kept();
    const over = Object.entries(marks.chats).map(([id, mark]) => [id, { ...mark, at: 0 }]);
    await Bun.write(file, JSON.stringify({ ...marks, chats: Object.fromEntries(over) }));
    const { client } = await rig.start();
    const store = client.port(SessionFileStore);
    const waiting = async () =>
      (await store.listContinuing({ folder })).chats.map(({ id }) => id).sort();
    await until(async () => (await waiting()).length > 0, 10_000);
    expect(await waiting()).toEqual([...begun].sort());

    await until(async () => (await waiting()).length === 0, 90_000);
    const answered = async (): Promise<string[]> => {
      const files = [...(await chatFiles(rig))];
      const texts = await Promise.all(
        files.map(async ([id, path]) => [id, await Bun.file(path).text()] as const),
      );
      return texts
        .filter(([, text]) => text.includes("Answered after the usage limit reset."))
        .map(([id]) => id)
        .sort();
    };
    const goOn = begun.filter((id) => id !== paused).sort();
    await until(async () => (await answered()).length >= goOn.length, 30_000);
    expect(await answered()).toEqual(goOn);
  },
  240_000,
);

realTest(
  "a reply cut off as the computer was restarted goes on, with the messages behind it, and those in a paused chat wait there still",
  async () => {
    const rig = await setup("60000");
    const folder = FolderPath.parse(rig.folder);
    const before = await rig.start();
    const chats = before.client.port(ChatSessionPort);
    const say = (threadId: ThreadId, text: string) =>
      chats.request({
        threadId,
        method: "prompt",
        params: { text, streamingBehavior: "followUp" },
      });
    const { threadId: busy } = await chats.open({ folderPath: folder, start: "new" });
    const wait = JSON.stringify({ command: "while [ ! -e go ]; do sleep 0.1; done" });
    await say(busy, `call_tool bash ${wait}`);
    // Nothing waits behind this one's reply.
    const { threadId: alone } = await chats.open({ folderPath: folder, start: "new" });
    await say(alone, `call_tool bash ${wait}`);
    const { threadId: paused } = await chats.open({ folderPath: folder, start: "new" });
    await say(paused, "hello");
    const textOf = async (threadId: ThreadId): Promise<string> => {
      const file = (await chatFiles(rig)).get(threadId);
      return file === undefined ? "" : Bun.file(file).text();
    };
    await until(async () => (await textOf(paused)).includes('"role":"assistant"'), 60_000);
    for (const threadId of [busy, alone])
      await until(async () => (await textOf(threadId)).includes("while [ ! -e go ]"), 60_000);
    await chats.request({ threadId: paused, method: "pause", params: {} });
    await say(busy, "then a pear");
    await say(paused, "then a plum");
    const kept = (threadId: ThreadId) =>
      Bun.file(join(rig.appDataDir, "waiting-messages", `${threadId}.json`));
    await until(async () => (await kept(busy).exists()) && (await kept(paused).exists()), 10_000);
    expect(await kept(alone).exists()).toBe(true);

    // As it goes down in good order: every program is asked to end, all at once.
    await Promise.all([crash(rig.folder, "SIGTERM"), rig.stop(before)]);
    await crash(rig.folder);
    await Bun.write(join(rig.folder, "go"), "");
    const { client } = await rig.start();
    // Nobody opened the chats whose reply was cut off.
    await until(async () => (await textOf(busy)).split("then a pear").length > 1, 90_000);
    const told = "in the middle of your reply";
    await until(async () => (await textOf(alone)).includes(told), 90_000);
    for (const threadId of [busy, alone]) {
      await until(async () => !(await kept(threadId).exists()), 30_000);
      const [before = "", after = ""] = (await textOf(threadId)).split(told);
      expect(before).toContain("while [ ! -e go ]");
      expect(after).toContain('"role":"assistant"');
    }

    const after = client.port(ChatSessionPort);
    expect(await textOf(paused)).not.toContain("then a plum");
    await after.open({ threadId: paused });
    const state = (await after.request({ threadId: paused, method: "get_state", params: {} })) as {
      readonly pausedAt?: number | null;
      readonly queuedMessages: { readonly followUp: readonly string[] };
    };
    expect(state.queuedMessages.followUp).toEqual(["then a plum"]);
    expect(await textOf(paused)).not.toContain("then a plum");
    await after.request({ threadId: paused, method: "resume", params: {} });
    await until(async () => (await textOf(paused)).includes("then a plum"), 60_000);
    await until(async () => !(await kept(paused).exists()), 10_000);
  },
  240_000,
);

realTest(
  "a note of a reply under way that a version from before such notes finished long ago begins nothing",
  async () => {
    const rig = await setup("60000");
    const before = await rig.start();
    const chats = before.client.port(ChatSessionPort);
    const folder = FolderPath.parse(rig.folder);
    const { threadId } = await chats.open({ folderPath: folder, start: "new" });
    await chats.request({ threadId, method: "prompt", params: { text: "hello" } });
    const textOf = async () => {
      const file = (await chatFiles(rig)).get(threadId);
      return file === undefined ? "" : Bun.file(file).text();
    };
    await until(async () => (await textOf()).includes('"role":"assistant"'), 60_000);
    const note = join(rig.appDataDir, "waiting-messages", `${threadId}.json`);
    await until(async () => !(await Bun.file(note).exists()), 10_000);
    await Promise.all([crash(rig.folder), rig.stop(before)]);
    const kept = { version: 1, at: 1, steering: [], followUp: [], pausedAt: null, goal: false };
    await Bun.write(note, JSON.stringify(kept));
    const sockets = await rig.sockets();
    await rig.start();
    await until(async () => !(await Bun.file(note).exists()), 60_000);
    // No program was started for it.
    expect((await rig.sockets()).filter((socket) => !sockets.includes(socket))).toEqual([]);
  },
  120_000,
);

realTest(
  "a new chat's first message, taken but shown by no reply yet, is there after the computer was started again",
  async () => {
    const rig = await setup("60000");
    const before = await rig.start();
    const chats = before.client.port(ChatSessionPort);
    const folder = FolderPath.parse(rig.folder);
    const { threadId } = await chats.open({ folderPath: folder, start: "new" });
    await chats.request({ threadId, method: "pause", params: {} });
    await chats.request({ threadId, method: "prompt", params: { text: "a first plum" } });
    const note = join(rig.appDataDir, "waiting-messages", `${threadId}.json`);
    await until(() => Bun.file(note).exists(), 10_000);
    // Its file has no message yet, and the list has its name all the same.
    const { sessions } = await before.client.port(SessionFileStore).listSessions({ folder });
    expect(sessions.map(({ id, firstPrompt }) => [id, firstPrompt])).toEqual([
      [threadId, "a first plum"],
    ]);
    await Promise.all([crash(rig.folder), rig.stop(before)]);

    const { client } = await rig.start();
    const after = client.port(ChatSessionPort);
    await after.open({ threadId });
    const state = await after.request({ threadId, method: "get_state", params: {} });
    expect(state).toMatchObject({ queuedMessages: { steering: ["a first plum"] } });
  },
  120_000,
);

realTest(
  "a goal goes on after the chat's omp ended by itself in the middle of a turn",
  async () => {
    const rig = await setup("60000");
    await Bun.write(join(rig.agentDir, "config.yml"), "goal:\n  continuationModes:\n    - rpc\n");
    const { client } = await rig.start();
    const chats = client.port(ChatSessionPort);
    const folder = FolderPath.parse(rig.folder);
    const { threadId } = await chats.open({ folderPath: folder, start: "new" });
    const events = await client.subscribe(ChatSessionPort, "event", { scope: threadId });
    let running = false;
    events.onEvent((payload) => {
      if (payload.kind === "event" && payload.event.type === "tool_execution_start") running = true;
    });
    const goal = async () =>
      (await chats.request({ threadId, method: "goal", params: { op: "get" } })) as {
        goal: { status: string } | null;
      };
    // The goal's own first turn, on which the tool call waits.
    const wait = JSON.stringify({ command: "while [ ! -e go ]; do sleep 0.1; done" });
    const objective = `call_tool bash ${wait}`;
    await chats.request({ threadId, method: "prompt", params: { text: `/goal ${objective}` } });
    await until(() => running, 60_000);
    await crash(rig.folder);
    await Bun.write(join(rig.folder, "go"), "");
    const [file = ""] = (await chatFiles(rig)).values();
    // omp pauses it as it starts again, and the app takes it up.
    const modes = async () =>
      (await Bun.file(file).text())
        .split("\n")
        .flatMap((line) => [.../"mode":"(goal(?:_paused)?)"/g[Symbol.matchAll](line)])
        .map(([, mode]) => mode);
    await until(async () => (await modes()).includes("goal_paused"), 60_000);
    await until(async () => (await modes()).at(-1) === "goal", 30_000);
    expect((await goal()).goal?.status).toBe("active");
    await until(async () => (await rig.requests()).includes("Continue active goal."), 30_000);
  },
  240_000,
);

realTest(
  "a page that comes back sends again what it heard no answer to, and what was written meanwhile: each stands in the chat once",
  async () => {
    const rig = await setup("60000");
    const folder = FolderPath.parse(rig.folder);
    const before = await rig.start();
    const { threadId } = await before.client
      .port(ChatSessionPort)
      .open({ folderPath: folder, start: "new" });
    const send = ({ client }: typeof before, text: string, sentAt: number) =>
      client.port(ChatSessionPort).request({
        threadId,
        method: "prompt",
        params: { text, streamingBehavior: "followUp" },
        sendId: `send-${sentAt.toString(36)}-abcdefghij`,
      });
    const chat = async (): Promise<string> => {
      const file = (await chatFiles(rig)).get(threadId);
      return file === undefined ? "" : Bun.file(file).text();
    };
    const sentAt = Date.now();
    await send(before, "take an apple", sentAt);
    await until(async () => (await chat()).includes('"role":"assistant"'), 60_000);
    await rig.stop(before);
    await crash(rig.folder);
    // A server from before these notes kept none.
    await rm(join(rig.appDataDir, "taken-sends.json"), { force: true });

    const after = await rig.start();
    const [again] = await Promise.all([
      send(after, "take an apple", sentAt),
      send(after, "take a quince", sentAt + 1),
      after.client.port(ChatSessionPort).open({ threadId }),
    ]);
    expect(again).toEqual({ resultFollows: false });
    await until(async () => (await chat()).includes("take a quince"), 60_000);
    const said = (await chat()).split("\n").filter((line) => line.includes('"role":"user"'));
    expect(said.filter((line) => line.includes("take an apple"))).toHaveLength(1);
    expect(said.filter((line) => line.includes("take a quince"))).toHaveLength(1);
  },
  240_000,
);

// Chats that outlive their server are Linux's: they start by `setsid`, and `crash` finds them in `/proc`.
const linuxTest = process.platform === "linux" ? test : test.skip;
linuxTest(
  "another harness's chat goes on too after a usage limit, and after an ended sign-in once somebody signed in again; a server that does not know it leaves it to one that does",
  async () => {
    const rig = await setup("60000", {}, { harnesses: (at) => [echoHarness(at)], omp: false });
    const folderPath = FolderPath.parse(rig.folder);
    const [limits, signIns] = ["usage", "sign-in"].map((name) =>
      Bun.file(join(rig.appDataDir, `${name}-resume.json`)),
    ) as [Bun.BunFile, Bun.BunFile];
    const before = await rig.start();
    const chats = before.client.port(ChatSessionPort);
    const stopped = [
      { mark: limits, text: "fail The limit is reached. retry-after-ms=3600000" },
      { mark: signIns, text: "fail No API key for echo" },
    ];
    const answered: (() => Promise<boolean>)[] = [];
    for (const { mark, text } of stopped) {
      const { threadId, sessionFile } = await chats.open({
        folderPath,
        start: "new",
        harness: "echo",
        harnesses: true,
      });
      await chats.request({ threadId, method: "prompt", params: { text } });
      // Opened anew each time: on Bun 1.3 a `Bun.file` goes by the length it saw first.
      const marked = async () =>
        (await readFile(mark.name as string, "utf8").catch(() => "")).includes(threadId);
      await until(marked, 10_000);
      // Said by the reader, and by the reply to the other try.
      answered.push(
        async () => (await Bun.file(sessionFile).text()).split(`"text":"${text}"`).length === 3,
      );
    }

    await rig.stop(before);
    await crash(rig.folder);
    // It comes back once the limit is over, and somebody signs in.
    const { chats: marks, ...rest } = (await limits.json()) as Kept;
    const over = Object.entries(marks).map(([id, mark]) => [id, { ...mark, at: 0 }]);
    await limits.write(JSON.stringify({ ...rest, chats: Object.fromEntries(over) }));
    await Bun.write(echoSignIn(rig.env.HOME as string), "");
    // First as a version of the app that does not know their harness, after "Go back": it leaves both as they are.
    const kept = async () => [await limits.json(), await signIns.json()];
    const asKept = await kept();
    const older = await rig.start({ harnesses: () => [] });
    await Bun.sleep(RESUME_AFTER_START_MS + 5_000);
    expect(await kept()).toEqual(asKept);
    expect(await Promise.all(answered.map((goesOn) => goesOn()))).toEqual([false, false]);
    await rig.stop(older);

    await rig.start();
    for (const goesOn of answered) await until(goesOn, 60_000);
  },
  180_000,
);
