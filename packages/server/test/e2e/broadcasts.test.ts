/**
 * Messages to all agents and chats (`src/broadcasts/`) through the whole server on real omp and the fake model: one starts
 * nothing, and each chat and each job reads it once, whatever ends in between.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readdir, readlink } from "node:fs/promises";
import {
  BroadcastsPort,
  type BroadcastTo,
  ChatSessionPort,
  FolderPath,
  ThreadId,
} from "@omp-app/contracts";
import { on, scout, tool } from "./agents-rig";
import { endServers, type RunningServer, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

const STEP_MS = 60_000;
const BOTH = { agents: true, chats: true };

interface Asked {
  readonly messages: readonly { readonly role: string; readonly content: unknown }[];
}

/** The test's chats and messages to all on one running server. */
function of({ client }: RunningServer, folder: string) {
  const chats = client.port(ChatSessionPort);
  const broadcasts = client.port(BroadcastsPort);
  return {
    broadcasts,
    begins: async () =>
      (await chats.open({ folderPath: FolderPath.parse(folder), start: "new" })).threadId,
    opens: (threadId: ThreadId) => chats.open({ threadId }),
    says: (threadId: ThreadId, text: string) =>
      chats.request({ threadId, method: "prompt", params: { text } }),
    /** Once this command runs in the chat. */
    runs: async (threadId: ThreadId, command: string) => {
      let begun = false;
      const events = await client.subscribe(ChatSessionPort, "event", { scope: threadId });
      events.onEvent((payload) => {
        const event = JSON.stringify(payload);
        begun ||= event.includes('"type":"tool_execution_start"') && event.includes(command);
      });
      await until(() => begun, STEP_MS);
    },
    settled: (threadId: ThreadId) =>
      until(async () => {
        const state = await chats.request({ threadId, method: "get_state", params: {} });
        return (state as { readonly isSettled: boolean }).isSettled;
      }, STEP_MS),
    sends: (text: string, to: BroadcastTo = BOTH, hours: number | null = 48) =>
      broadcasts.send({ text, to, hours, zone: "Asia/Shanghai", call: crypto.randomUUID() }),
    list: async () => (await broadcasts.list({})).broadcasts,
  };
}

/** Reads what the fake model was asked, as the texts of each request's messages. */
function asked(requests: () => Promise<string>) {
  const all = async (): Promise<string[][]> =>
    (await requests())
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) =>
        (JSON.parse(line) as Asked).messages.map(({ content }) =>
          typeof content === "string" ? content : JSON.stringify(content),
        ),
      );
  /** The first request that holds these words, once there is one. */
  const with_ = async (words: string): Promise<string[]> => {
    let found: string[] | undefined;
    await until(async () => {
      found = (await all()).find((texts) => texts.some((text) => text.includes(words)));
      return found !== undefined;
    }, STEP_MS);
    return found ?? [];
  };
  return { all, with_ };
}

/** Ends the omp of each chat in this folder, as a crash does. */
async function crash(folder: string): Promise<void> {
  for (const pid of (await readdir("/proc")).filter((name) => /^\d+$/.test(name))) {
    const [at, line] = await Promise.all([
      readlink(`/proc/${pid}/cwd`).catch(() => ""),
      Bun.file(`/proc/${pid}/cmdline`)
        .text()
        .catch(() => ""),
    ]);
    if (at === folder && line.includes("app-host-socket")) process.kill(Number(pid), "SIGKILL");
  }
}

/** Where in a request's messages these words stand. */
const places = (texts: readonly string[], words: string): number[] =>
  texts.flatMap((text, at) => (text.includes(words) ? [at] : []));

describe("a message to all, on real omp", () => {
  realTest(
    "a chat at work reads it at its next step, one at rest before its next answer, each once; one begun later does not",
    async () => {
      const { start, folder, requests } = await setup("60000");
      const { begins, says, runs, settled, sends, list, broadcasts } = of(await start(), folder);
      const model = asked(requests);
      const [works, rests] = [await begins(), await begins()];
      await says(rests, "count_reply rests-1");
      await settled(rests);
      await says(works, "slow_tool 8");
      await runs(works, "sleep 8");
      const before = (await model.all()).length;

      const words = "The staging server is down until Friday.";
      await sends(words);
      const read = await model.with_(words);
      // The step after the tool that ran as it was sent.
      expect(places(read, "slow-tool-done")[0]).toBeLessThan(places(read, words)[0] ?? 0);
      await settled(works);
      await until(async () => (await list())[0]?.chats === 1, STEP_MS);
      // It started nothing in the chat at rest.
      const since = (await model.all()).slice(before);
      expect(since.filter((texts) => places(texts, "rests-1").length > 0)).toEqual([]);

      await says(rests, "count_reply rests-2");
      const next = await model.with_("rests-2");
      expect(places(next, words)).toEqual([(places(next, "rests-2")[0] ?? 0) - 1]);
      expect(next.join("\n")).toContain("The user sent this to all agents and chats on");
      await settled(rests);
      await says(rests, "count_reply rests-3");
      expect(places(await model.with_("rests-3"), words)).toHaveLength(1);
      expect(await list()).toMatchObject([{ text: words, chats: 2, agents: [] }]);

      const later = await begins();
      await says(later, "count_reply later-1");
      expect(places(await model.with_("later-1"), words)).toEqual([]);

      // Taken back, it reaches nobody who had not got it.
      await settled(rests);
      const { id } = await sends("Use port 9000.");
      await broadcasts.takeBack({ id });
      await says(rests, "count_reply rests-4");
      expect(places(await model.with_("rests-4"), "Use port 9000.")).toEqual([]);
    },
    180_000,
  );

  realTest(
    "every job that begins while one counts has it in its first words, and one that works then reads it too",
    async () => {
      const { start, folder, requests } = await setup("60000");
      const running = await start();
      const { sends, runs, list, broadcasts } = of(running, folder);
      const { agents, job } = on(running);
      const model = asked(requests);
      const can = { ...scout.can, tools: ["bash"] };
      await agents.save({ agent: { ...scout, can }, revision: null });
      await agents.give({ id: "scout", text: "slow_tool 8", call: "c1" });
      const working = await job("slow_tool 8", (each) => each.chat !== null);
      await runs(ThreadId.parse(working.chat), "sleep 8");
      const words = "The boards have moved.";
      const { id } = await sends(words, { agents: true, chats: false });
      const read = await model.with_(words);
      expect(places(read, "slow-tool-done")[0]).toBeLessThan(places(read, words)[0] ?? 0);
      await until(async () => (await list())[0]?.agents.length === 1, STEP_MS);
      const closes = (thread: string) => tool("thread_state", { id: thread, state: "closed" });
      const { threads } = on(running);
      const ends = async (title: string, thread: typeof working.thread) => {
        await threads.message({ id: thread, text: closes(thread), sendId: crypto.randomUUID() });
        await job(title, (each) => each.state === "done");
      };
      await ends("slow_tool 8", working.thread);

      await agents.give({ id: "scout", text: "Look again", call: "c2" });
      const first = await model.with_("Look again");
      expect(places(first, words)).toEqual(places(first, "Look again"));
      const second = await job("Look again", (each) => each.chat !== null);
      await ends("Look again", second.thread);
      // Read once: in its first words, not once more at a step.
      const all = (await model.all()).filter((texts) => places(texts, "Look again").length > 0);
      for (const texts of all) expect(places(texts, words)).toHaveLength(1);

      await broadcasts.takeBack({ id });
      await agents.give({ id: "scout", text: "And again", call: "c3" });
      expect(places(await model.with_("And again"), words)).toEqual([]);
      expect(await list()).toMatchObject([{ agents: ["scout"], chats: 0 }]);
    },
    240_000,
  );

  realTest(
    "an agent sends one itself only where the user allows it",
    async () => {
      const { start, folder, requests } = await setup("60000");
      const running = await start();
      const { begins, says, settled, list } = of(running, folder);
      const { agents, job, say, posted } = on(running);
      const model = asked(requests);
      const chat = await begins();
      await says(chat, "count_reply mine-1");
      await settled(chat);

      await agents.save({ agent: { ...scout, sends: true }, revision: null });
      await agents.give({ id: "scout", text: "Look around", call: "c1" });
      const allowed = await job("Look around", (each) => each.chat !== null);
      const words = "The north board is closed.";
      await say(allowed.thread, tool("broadcast", { text: words, to: "chats", hours: 24 }));
      expect((await posted(allowed.thread, words))?.by).toEqual({ kind: "app" });
      expect(await list()).toMatchObject([{ by: { kind: "agent", name: "Scout" }, chats: 0 }]);
      await says(chat, "count_reply mine-2");
      const next = await model.with_("mine-2");
      expect(places(next, words)).toHaveLength(1);
      expect(next.join("\n")).toMatch(/The agent \\?"Scout\\?" sent this to all chats on/);
      await say(allowed.thread, tool("thread_state", { id: allowed.thread, state: "closed" }));
      await job("Look around", (each) => each.state === "done");

      const { revision } = await agents.read({ id: "scout" });
      await agents.save({ agent: { ...scout, sends: false }, revision });
      await agents.give({ id: "scout", text: "Look again", call: "c2" });
      const not = await job("Look again", (each) => each.chat !== null);
      await say(not.thread, "tool_has broadcast text");
      await model.with_("tool_has broadcast text");
      await say(not.thread, "count_reply after-that");
      expect((await model.with_("after-that")).join("\n")).toContain("broadcast missing text");
    },
    180_000,
  );

  realTest(
    "one on its way is read once, though the server is restarted or the chat's omp ends before the chat has read it",
    async () => {
      const { start, stop, folder, requests } = await setup("60000");
      const running = await start();
      const before = of(running, folder);
      const model = asked(requests);
      const chat = await before.begins();
      await before.says(chat, "slow_tool 8");
      await before.runs(chat, "sleep 8");
      const words = "Nobody deploys today.";
      await before.sends(words);
      await stop(running);

      const { opens, says, runs, sends, list, settled } = of(await start(), folder);
      await opens(chat);
      await model.with_(words);
      await until(async () => (await list())[0]?.chats === 1, STEP_MS);
      await settled(chat);
      await says(chat, "count_reply after-the-restart");
      expect(places(await model.with_("after-the-restart"), words)).toHaveLength(1);
      await settled(chat);

      await says(chat, "slow_tool 30");
      await runs(chat, "sleep 30");
      const lost = "The key is with Kim.";
      await sends(lost);
      await crash(folder);
      // Its omp is started again and told to go on, and reads it in that turn.
      expect(places(await model.with_(lost), lost)).toHaveLength(1);
      await until(async () => (await list())[0]?.chats === 1, STEP_MS);
    },
    180_000,
  );
});
