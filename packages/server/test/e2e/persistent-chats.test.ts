/**
 * Persistent agents (`src/persistent/`) through the whole server on real omp and the fake model: a chat's mark, which the
 * person or the chat itself sets, the summary such a chat makes in a quiet hour, and the news that waits for it after that.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BroadcastsPort,
  ChatSessionPort,
  chatMention,
  FolderPath,
  PersistentChatsPort,
  type ThreadId,
  WorkThreadId,
  WorkThreadsPort,
  withChatsNamed,
} from "@omp-app/contracts";
import { tool } from "./agents-rig";
import { endServers, type RunningServer, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

const STEP_MS = 60_000;

/** The test's chats on one running server. */
function of({ client }: RunningServer, folder: string) {
  const chats = client.port(ChatSessionPort);
  const persistent = client.port(PersistentChatsPort);
  const settled = (threadId: ThreadId) =>
    until(async () => {
      const state = await chats.request({ threadId, method: "get_state", params: {} });
      return (state as { readonly isSettled: boolean }).isSettled;
    }, STEP_MS);
  return {
    chats,
    persistent,
    begins: async () =>
      (await chats.open({ folderPath: FolderPath.parse(folder), start: "new" })).threadId,
    /** Says it in the chat and waits for the turn's end. */
    says: async (threadId: ThreadId, text: string) => {
      await chats.request({ threadId, method: "prompt", params: { text } });
      await settled(threadId);
    },
    settled,
    rows: async () => (await persistent.list({})).chats,
    /** The types of what the chat's program tells from now on. */
    hears: async (threadId: ThreadId): Promise<string[]> => {
      const types: string[] = [];
      const events = await client.subscribe(ChatSessionPort, "event", { scope: threadId });
      events.onEvent((payload) => {
        if (payload.kind === "event") types.push(payload.event.type);
      });
      return types;
    },
  };
}

interface Asked {
  readonly messages: readonly { readonly content: unknown }[];
}

/** The texts of the last request to the fake model that holds these words, once there is one. */
async function asked(requests: () => Promise<string>, words: string): Promise<string[]> {
  let found: string[] | undefined;
  await until(async () => {
    found = (await requests())
      .split("\n")
      .filter((line) => line.includes(words))
      .map((line) =>
        (JSON.parse(line) as Asked).messages.map(({ content }) =>
          typeof content === "string" ? content : JSON.stringify(content),
        ),
      )
      .findLast((texts) => texts.some((text) => text.includes(words)));
    return found !== undefined;
  }, STEP_MS);
  return found ?? [];
}

const place = (texts: readonly string[], words: string): number =>
  texts.findIndex((text) => text.includes(words));

describe("persistent agents, on real omp", () => {
  realTest(
    "the person marks a chat: it stands in the list with its row, reads so with its next turn, and all is there after a restart",
    async () => {
      const { start, stop, folder, requests } = await setup("60000");
      const first = await start();
      const { persistent, begins, says, rows } = of(first, folder);
      const [marked, begun] = [await begins(), await begins()];
      await says(marked, "count_reply marked-1");
      // One that begins as a persistent agent has no file yet, and hears nothing of it.
      await persistent.set({ chat: begun, persistent: true });
      expect(await rows()).toMatchObject([{ chat: begun, session: null }]);
      await says(begun, "count_reply begun-1");
      expect(place(await asked(requests, "begun-1"), "made this chat a persistent agent")).toBe(-1);
      await until(async () => (await rows())[0]?.session?.id === begun, STEP_MS);

      await persistent.set({ chat: marked, persistent: true });
      expect((await rows()).map(({ chat }) => chat)).toEqual([begun, marked]);
      expect((await rows())[1]?.session).toMatchObject({ id: marked, cwd: folder });
      await says(marked, "count_reply marked-2");
      const read = await asked(requests, "marked-2");
      expect(place(read, "The user made this chat a persistent agent")).toBe(
        place(read, "marked-2") - 1,
      );

      await stop(first);
      const next = of(await start(), folder);
      expect((await next.rows()).map(({ chat }) => chat)).toEqual([begun, marked]);
      await next.persistent.set({ chat: marked, persistent: false });
      expect((await next.rows()).map(({ chat }) => chat)).toEqual([begun]);
    },
    180_000,
  );

  realTest(
    "a chat switches itself with its tool, and a line in it says so",
    async () => {
      const { start, folder, requests } = await setup("60000");
      const running = await start();
      const { begins, says, rows, hears } = of(running, folder);
      const chat = await begins();
      const types = await hears(chat);
      await says(chat, tool("persistent_agent", { persistent: true }));
      expect((await rows()).map((row) => row.chat)).toEqual([chat]);
      expect(types).toContain("tool_execution_start");
      await says(chat, "count_reply later");
      const read = await asked(requests, "later");
      expect(read.join("\n")).toContain("This chat is now a persistent agent, by its own choice.");
      expect(read.join("\n")).toContain("it stands under Agents in the user's chat list.");
      await says(chat, tool("persistent_agent", { persistent: false }));
      expect(await rows()).toEqual([]);
    },
    180_000,
  );

  realTest(
    "one of them brings a normal chat into a thread only once the person named it; a normal chat brings it into one",
    async () => {
      const { start, folder, requests } = await setup("60000");
      const running = await start();
      const { persistent, begins, says } = of(running, folder);
      const threads = running.client.port(WorkThreadsPort);
      const [agent, normal] = [await begins(), await begins()];
      await says(agent, "count_reply agent-1");
      await says(normal, "count_reply normal-1");
      await persistent.set({ chat: agent, persistent: true });
      const opens = (more: object) =>
        tool("thread_open", { title: "The router", kind: "task", text: "Mend it", ...more });
      for (const way of [{ share_with: normal }, { chat: normal }]) {
        await says(agent, opens(way));
        // The last of what the model reads is what the call came back with.
        expect((await asked(requests, "Mend it")).at(-1)).toContain(
          "only once the user has named that chat to it with @",
        );
      }
      expect((await threads.list({})).threads).toEqual([]);

      await says(normal, opens({ share_with: agent }));
      expect((await threads.list({})).threads).toMatchObject([{ owner: normal }]);
      const SHARED = "is shared with this chat by";
      expect((await asked(requests, SHARED)).join("\n")).toContain("agent-1");

      await says(agent, withChatsNamed(`count_reply agent-2 ${chatMention(normal, "The trip")}`));
      await says(agent, opens({ share_with: normal }));
      expect((await threads.list({})).threads).toMatchObject([{ owner: agent }, { owner: normal }]);
      await until(
        async () =>
          (await requests())
            .split("\n")
            .some((line) => line.includes("normal-1") && line.includes(SHARED)),
        STEP_MS,
      );
    },
    180_000,
  );

  realTest(
    "one that the person allows it messages everyone with a tool every chat can look up; any other is refused",
    async () => {
      const { start, folder, requests } = await setup("60000");
      const running = await start();
      const { persistent, begins, says, rows } = of(running, folder);
      const [lead, other] = [await begins(), await begins()];
      await says(other, "count_reply other-1");
      const sends = tool("bash", {
        command: `broadcast -j '{"text":"The router restarts.","to":"all","hours":24}'`,
      });
      await says(lead, sends);
      expect((await asked(requests, "May message everyone")).join("\n")).toContain(
        "The user has not allowed this chat messages to all.",
      );

      await persistent.set({ chat: lead, persistent: true });
      await persistent.allow({ chat: lead, toAll: true });
      expect(await rows()).toMatchObject([{ chat: lead, toAll: true }]);
      await says(lead, sends);
      const { broadcasts } = await running.client.port(BroadcastsPort).list({});
      expect(broadcasts).toMatchObject([
        { by: { kind: "chat", chat: lead }, text: "The router restarts." },
      ]);
      await says(other, "count_reply other-2");
      const read = await asked(requests, "other-2");
      expect(place(read, "sent this to all agents and chats")).toBe(place(read, "other-2") - 1);
    },
    180_000,
  );

  realTest(
    "a quiet one is summarised by itself; news of a thread waits for its next turn, and the thread's end wakes it",
    async () => {
      const { start, folder, requests, agentDir } = await setup("60000");
      await appendFile(join(agentDir, "config.yml"), "compaction:\n  keepRecentTokens: 1\n");
      const running = await start({ quietSummary: { above: 1, quietMs: 1_500 } });
      const { persistent, begins, says, settled, hears } = of(running, folder);
      const [lead, helper] = [await begins(), await begins()];
      await says(lead, "count_reply marmalade");
      await says(
        lead,
        tool("thread_open", { title: "Look", kind: "task", text: "Look at it.", chat: helper }),
      );
      const thread = /Opened thread (\S+)/.exec(
        (await asked(requests, "Opened thread")).join("\n"),
      )?.[1];
      // The helper is told of its thread, and answers that turn.
      await asked(requests, "Look at it.");
      await settled(helper);

      const types = await hears(lead);
      await persistent.set({ chat: lead, persistent: true });
      await until(() => types.includes("auto_compaction_end"), STEP_MS);
      await says(helper, tool("thread_update", { id: thread, text: "Half of it is done." }));
      const told = await asked(requests, "sleeps and reads it with its next turn");
      expect(told.join("\n")).toContain("Posted ");
      await Bun.sleep(3_000);
      expect(types).not.toContain("agent_start");
      // Its next turn reads the summary, the last messages, the mark and the news, and only then what it is told.
      await says(helper, tool("thread_state", { id: thread, state: "closed" }));
      await until(() => types.includes("agent_start"), STEP_MS);
      const read = await asked(requests, "it closed the thread");
      const places = [
        "<summary>",
        "  count_reply marmalade",
        "The user made this chat a persistent agent",
        "Half of it is done.",
        "it closed the thread",
      ].map((words) => place(read, words));
      expect(places).not.toContain(-1);
      expect(places).toEqual(places.toSorted((a, b) => a - b));
      // Awake, it hears news at once again.
      await settled(lead);
      await says(helper, tool("thread_update", { id: thread, text: "One more thing." }));
      await asked(requests, "it posted an update:\\n\\n  One more thing.");
    },
    180_000,
  );

  realTest(
    "a request goes to the agent that takes them, another chat joins it, and the agent's steps are refused until the plan has its yes",
    async () => {
      const { start, folder, requests } = await setup("60000");
      const running = await start();
      const { persistent, begins, says, settled } = of(running, folder);
      const threads = running.client.port(WorkThreadsPort);
      const [builder, asker, second] = [await begins(), await begins(), await begins()];
      await persistent.set({ chat: builder, persistent: true });
      await persistent.takeRequests({ chat: builder, requests: true });

      const asks = { title: "Sort by age", kind: "feature", request: true };
      await says(asker, tool("thread_open", { ...asks, text: "The guide names no order." }));
      const id = WorkThreadId.parse(
        /Opened thread (\S+)/.exec((await asked(requests, "Opened thread")).join("\n"))?.[1],
      );
      const read = () => threads.read({ id });
      expect((await read()).summary).toMatchObject({ owner: builder, kind: "feature" });
      await asked(requests, "Before their yes build nothing");
      await settled(builder);
      await says(second, tool("thread_open", { ...asks, text: "The oldest first.", same: id }));
      expect((await read()).entries.at(-1)).toMatchObject({
        type: "update",
        by: { kind: "chat", threadId: second },
        text: "Asks for the same:\n\nThe oldest first.",
      });
      await settled(builder);

      const step = tool("thread_update", { id, text: "Done.", progress: { done: 1, total: 1 } });
      await says(builder, step);
      await asked(requests, "its plan comes first");
      const plan = { id: "plan", type: "decide", plan: true, question: "Build it?" };
      await says(builder, tool("thread_ask", { id, questions: [plan] }));
      const ask = (await read()).entries.at(-1);
      expect(ask).toMatchObject({
        type: "question",
        questions: [
          { options: [{ label: "Build it" }, { label: "Change it" }, { label: "Don't build it" }] },
        ],
      });
      await threads.answer({
        id,
        ask: ask?.id ?? "",
        questionId: "plan",
        answer: { picked: ["Build it"], skipped: false },
      });
      await asked(requests, "The user said yes: build it.");
      await settled(builder);
      await says(builder, step);
      expect((await read()).summary.progress).toMatchObject({ done: 1, total: 1 });
    },
    180_000,
  );
});
