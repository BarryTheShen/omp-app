/**
 * The summary a chat makes of itself in a quiet hour (`summarise_when_quiet`, `src/chat-host/quiet-summary.ts`) and the
 * `persistent_agent` tool, end to end on the fake model provider. Runs from source and compiled
 * (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import type { ChatEvent, HostRequest } from "@omp-app/contracts/chat-host";
import {
  type Chat,
  chatHostChats,
  lastReply,
  PROGRAMS,
  realTest,
  resultOf,
} from "./sdk-chat-host-harness";

const chats = chatHostChats();
afterEach(() => chats.stopAll(), 60_000);

// omp keeps the newest 20,000 tokens out of a summary: here nothing but the last message.
const KEEPS_LITTLE = { config: "compaction:\n  keepRecentTokens: 1\n" };
const QUIET = { above: 1, quietMs: 1_000 };

const begins = (event: ChatEvent): boolean =>
  event.type === "auto_compaction_start" && event.reason === "idle";
const ends = (event: ChatEvent): boolean => event.type === "auto_compaction_end";
/** The messages put back after a summary: hidden ones, which only the file has. */
const leftIn = async (chat: Chat) =>
  (await chat.client.request("get_entries", {})).entries.flatMap((entry) =>
    entry.type === "custom_message" && entry.customType === "last-messages" ? [entry] : [],
  );
const settled = (event: ChatEvent): boolean => event.type === "session_settled";
const says = async (chat: Chat, text: string): Promise<void> => {
  const mark = chat.events.length;
  await chat.client.request("prompt", { text });
  await chat.nextAfter(mark, settled);
};

describe("a chat that summarises itself in a quiet hour", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: once it is quiet, with its last messages left word for word, and once only`,
      async () => {
        const chat = await chats.start(command, KEEPS_LITTLE);
        await chat.client.hello;
        await says(chat, "count_reply marmalade");
        await says(chat, "count_reply second");
        // Nobody asked for it, nor does it hold enough.
        await Bun.sleep(2_000);
        await chat.client.request("summarise_when_quiet", { above: 1_000_000, quietMs: 500 });
        await Bun.sleep(2_000);
        expect(chat.events.some(({ event }) => begins(event))).toBe(false);

        const mark = chat.events.length;
        expect(await chat.client.request("summarise_when_quiet", QUIET)).toEqual({});
        await chat.nextAfter(mark, begins);
        const end = await chat.nextAfter(mark, ends);
        expect(end).toMatchObject({ aborted: false, result: expect.anything() });
        await Bun.sleep(4_000);
        const left = await leftIn(chat);
        expect(left).toHaveLength(1);
        expect(left[0]).toMatchObject({ display: false, attribution: "agent" });
        const words = `${left[0]?.content}`;
        expect(words).toContain("The user, ");
        expect(words).toContain("  count_reply marmalade");
        expect(words).toContain("  count-1 marmalade");
        // The last message stands in the chat as it was.
        expect(words).not.toContain("count-2");

        // It started no turn, and it was not made again while nothing happened.
        const since = chat.events.slice(mark).map(({ event }) => event);
        expect(since.filter(begins)).toHaveLength(1);
        expect(since.some(({ type }) => type === "agent_start")).toBe(false);
        expect((await chat.client.request("get_state", {})).isSettled).toBe(true);

        // The next turn reads both, the summary and the words.
        await says(chat, "context_has marmalade");
        expect(lastReply(chat)).toBe("context has marmalade");
        await says(chat, "context_has Nothing");
        expect(lastReply(chat)).toBe("context has Nothing");
      },
      90_000,
    );

    programTest(
      `${program.name}: a message that comes meanwhile ends the summary and is answered at once`,
      async () => {
        const chat = await chats.start(command, KEEPS_LITTLE);
        await chat.client.hello;
        await says(chat, "count_reply slow_summary");
        await says(chat, "count_reply second");
        const mark = chat.events.length;
        await chat.client.request("summarise_when_quiet", QUIET);
        await chat.nextAfter(mark, begins);
        await Bun.sleep(500);
        const asked = performance.now();
        await says(chat, "count_reply third");
        expect(performance.now() - asked).toBeLessThan(4_000);
        const since = chat.events.slice(mark).map(({ event }) => event);
        expect(since.find(ends)).toMatchObject({ aborted: true });
        expect(await leftIn(chat)).toEqual([]);
      },
      90_000,
    );

    programTest(
      `${program.name}: not while a job of its own runs, nor in a chat that is a normal one again`,
      async () => {
        const chat = await chats.start(command, KEEPS_LITTLE);
        await chat.client.hello;
        await says(chat, "count_reply first");
        await says(chat, "count_reply second");
        await chat.client.request("summarise_when_quiet", QUIET);
        await chat.client.request("summarise_when_quiet", { above: null });
        await Bun.sleep(3_000);
        expect(chat.events.some(({ event }) => begins(event))).toBe(false);
        await chat.client.request("prompt", { text: "run_background_job" });
        await chat.next((event) => event.type === "agent_end");
        await chat.client.request("summarise_when_quiet", QUIET);
        await Bun.sleep(4_000);
        expect(await chat.client.request("get_jobs", {})).toMatchObject({
          jobs: { running: [expect.anything()] },
        });
        expect(chat.events.some(({ event }) => begins(event))).toBe(false);
      },
      60_000,
    );

    programTest(
      `${program.name}: the chat says itself what it is, through the app`,
      async () => {
        const chat = await chats.start(command);
        const asked: HostRequest[] = [];
        chat.client.onRequest(async (request) => {
          asked.push(request);
          return { content: [{ type: "text", text: "It is one now." }] };
        });
        await chat.client.hello;
        await chat.client.request("prompt", {
          text: 'call_tool persistent_agent {"persistent":true}',
        });
        await chat.next(resultOf("1"));
        expect(lastReply(chat)).toBe("tool said: It is one now.");
        expect(asked).toMatchObject([{ method: "app.persistent", params: { persistent: true } }]);
      },
      60_000,
    );
  }
});
