/**
 * Agents (`src/agents/`) through the whole server on real omp and the fake model: each job is one Workbench thread and one
 * fresh chat in the agent's own folder, whoever gives it, and a server that ends in the middle of one loses nothing and
 * starts nothing twice.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { AGENT_WAKE_PATH, ChatSessionPort, FolderPath, RunningChatsPort } from "@omp-app/contracts";
import { on, scout, tool } from "./agents-rig";
import { endServers, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

describe("agents on real omp", () => {
  realTest(
    "a job is a thread and a fresh chat of the agent's, which posts there, hears what is written there and ends as it closes the thread; the next job is another chat",
    async () => {
      // omp reads what is in a folder's `.omp`, as it does outside the tests.
      const { start, requests } = await setup("60000", { FAKE_OPENAI_ENABLE_RULES: "1" });
      const { agents, threads, job, posted } = on(await start());
      await agents.save({ agent: scout, revision: null });
      const { id } = await agents.give({ id: "scout", text: "Look around", call: "c1" });
      const first = await job("Look around", (each) => each.chat !== null);
      expect(first.id).toBe(id);
      expect((await threads.read({ id: first.thread })).summary).toMatchObject({
        title: "Look around",
        kind: "task",
        owner: first.chat,
        tags: ["scout"],
      });
      // It starts in the agent's own folder, on the agent's own words.
      await until(async () => (await requests()).includes(scout.brief), 30_000);
      // Behind its wall it is told as every chat is what needs the user's own yes.
      expect(await requests()).toContain("- Money, accounts and passwords");

      const say = (text: string) =>
        threads.message({ id: first.thread, text, sendId: crypto.randomUUID() });
      await say(tool("thread_update", { id: first.thread, text: "Two new ones." }));
      expect((await posted(first.thread, "Two new ones."))?.by).toMatchObject({
        kind: "chat",
        threadId: first.chat,
      });
      const note = "The north board asks for a sign-in.";
      await say(tool("agent_notes", { action: "add", text: note }));
      const notes = async () => (await agents.read({ id: "scout" })).notes;
      await until(async () => (await notes()).length === 1, 30_000);
      expect(await notes()).toMatchObject([{ id: "n1", text: note, thread: first.thread }]);
      await say(tool("thread_state", { id: first.thread, state: "closed" }));
      await job("Look around", (each) => each.state === "done");

      await agents.give({ id: "scout", text: "Look again", call: "c2" });
      const second = await job("Look again", (each) => each.chat !== null);
      expect(second.chat).not.toBe(first.chat);
      expect(second.thread).not.toBe(first.thread);
      // What the first one noted stands in the next one's first words.
      await until(
        async () => (await requests()).includes(`thread ${first.thread}): ${note}`),
        30_000,
      );
    },
    180_000,
  );

  realTest(
    "another chat hands it a job by its name and hears of it; a program wakes it from the server's own computer",
    async () => {
      const { start, folder } = await setup("60000");
      const running = await start();
      const { agents, threads, job, posted } = on(running);
      await agents.save({ agent: scout, revision: null });
      const chat = running.client.port(ChatSessionPort);
      const main = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const heard: string[] = [];
      const events = await running.client.subscribe(ChatSessionPort, "event", {
        scope: main.threadId,
      });
      events.onEvent((payload) => heard.push(JSON.stringify(payload)));
      const opening = {
        title: "Check the docs",
        kind: "task",
        text: "All of them",
        agent: "Scout",
      };
      await chat.request({
        threadId: main.threadId,
        method: "prompt",
        params: { text: tool("thread_open", opening) },
      });
      const handed = await job("Check the docs", (each) => each.chat !== null);
      expect(handed.why.kind).toBe("chat");
      expect((await threads.read({ id: handed.thread })).entries[0]).toMatchObject({
        by: { kind: "chat", threadId: main.threadId },
      });
      await threads.message({
        id: handed.thread,
        text: tool("thread_update", { id: handed.thread, text: "Read them, all fine." }),
        sendId: crypto.randomUUID(),
      });
      await posted(handed.thread, "Read them, all fine.");
      // The chat that handed it over is told, by a notice of its own.
      await until(() => heard.some((event) => event.includes("Read them, all fine.")), 60_000);
      // Notes from job to job are an agent's: no other chat has the tool.
      await chat.request({
        threadId: main.threadId,
        method: "prompt",
        params: { text: "tool_has agent_notes add", streamingBehavior: "followUp" },
      });
      await until(() => heard.some((event) => event.includes("agent_notes missing add")), 60_000);

      const wake = (body: unknown, token = running.server.token) =>
        fetch(`${running.server.url}${AGENT_WAKE_PATH}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const word = { agent: "scout", from: "watcher", text: "Disk 91 % full" };
      expect((await wake(word, "guess")).status).toBe(401);
      expect((await wake({ ...word, from: "stranger" })).status).toBe(400);
      expect((await wake(word)).status).toBe(200);
      const woken = await job("Disk 91 % full", (each) => each.chat !== null);
      expect(woken.why).toMatchObject({ kind: "program", from: "watcher" });
      expect(woken.chat).not.toBe(handed.chat);

      // What it asks in its thread waits for the person in every list of what runs.
      const question = { id: "free", type: "decide", question: "Free some of it?" };
      await threads.message({
        id: woken.thread,
        text: tool("thread_ask", { id: woken.thread, questions: [question] }),
        sendId: crypto.randomUUID(),
      });
      await job("Disk 91 % full", (each) => each.state === "asks");
      const runs = running.client.port(RunningChatsPort);
      await until(
        async () =>
          (await runs.list({})).chats.find(({ threadId }) => threadId === woken.chat)?.state ===
          "waiting",
        10_000,
      );
    },
    180_000,
  );

  realTest(
    "a server that ends in the middle of a job goes on with it: the same chat, no second one, and the job that waited begins",
    async () => {
      const { start, stop } = await setup("60000");
      const first = await start();
      const before = on(first);
      await before.agents.save({ agent: scout, revision: null });
      await before.agents.setAtWork({ atWork: 1 });
      await before.agents.give({ id: "scout", text: "slow_tool 5", call: "c1" });
      const working = await before.job("slow_tool 5", (each) => each.chat !== null);
      await before.agents.give({ id: "scout", text: "Then this", call: "c2" });
      const waiting = await before.job("Then this", (each) => each.thread !== null);
      expect(waiting).toMatchObject({ state: "waiting", chat: null });
      // Written while it waits, it is the job's own chat that reads it, not the one the thread would go to else.
      await before.threads.message({
        id: waiting.thread,
        text: "And tell me why.",
        sendId: crypto.randomUUID(),
      });
      await stop(first);

      const after = on(await start());
      expect((await after.jobs()).map(({ title, chat }) => [title, chat])).toEqual([
        ["Then this", null],
        ["slow_tool 5", working.chat],
      ]);
      // The same call sent again by an app that heard no answer is the job there is.
      await after.agents.give({ id: "scout", text: "slow_tool 5", call: "c1" });
      expect(await after.jobs()).toHaveLength(2);
      await after.threads.message({
        id: working.thread,
        text: tool("thread_state", { id: working.thread, state: "closed" }),
        sendId: crypto.randomUUID(),
      });
      await after.job("slow_tool 5", (each) => each.state === "done");
      const begun = await after.job("Then this", (each) => each.chat !== null);
      expect(begun.chat).not.toBe(working.chat);
      const chats = (await after.jobs()).map(({ chat }) => chat);
      expect(new Set(chats).size).toBe(2);
    },
    180_000,
  );
});
