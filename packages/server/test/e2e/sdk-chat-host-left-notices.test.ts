/**
 * Notices the server leaves in a chat without starting a turn (`leave_notice`, `src/chat-host/left-notices.ts`), end to
 * end on the fake model provider. Runs from source and compiled (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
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

const notice = (id: string, text: string) => ({ id, source: "broadcast", text });
const isNotice = (event: ChatEvent): boolean =>
  event.type === "message_end" &&
  event.message.role === "custom" &&
  event.message.customType === "app-notice";
const noticesIn = (chat: Chat): number => chat.events.filter(({ event }) => isNotice(event)).length;

describe("notices left in a chat", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: at rest one stands in the chat at once, once, and starts nothing; the next turn reads it`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        await chat.client.request("prompt", { text: "count_reply first" });
        await chat.next((event) => event.type === "session_settled");
        const mark = chat.events.length;
        const left = notice("n1", "The office is <closed> on Friday.");
        expect(await chat.client.request("leave_notice", left)).toEqual({});
        // Asked again, as by the server after this one, it stands there once.
        expect(await chat.client.request("leave_notice", left)).toEqual({});
        expect(noticesIn(chat)).toBe(1);
        const event = await chat.next(isNotice);
        expect(event).toMatchObject({
          message: {
            content:
              '<app-notice source="broadcast">\nThe office is &lt;closed&gt; on Friday.\n</app-notice>',
            display: true,
            details: { source: "broadcast", id: "n1" },
            attribution: "agent",
          },
        });
        await Bun.sleep(1_000);
        const after = chat.events.slice(mark).map(({ event: { type } }) => type);
        expect(after).not.toContain("agent_start");
        expect((await chat.client.request("get_state", {})).queuedMessages).toMatchObject({
          steering: [],
          followUp: [],
        });
        await chat.client.request("prompt", { text: "context_has Friday." });
        await chat.nextAfter(mark, (each) => each.type === "session_settled");
        expect(lastReply(chat)).toBe("context has Friday.");
      },
      60_000,
    );

    programTest(
      `${program.name}: a turn that runs reads one at its next step, and only then is it answered`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        await chat.client.request("prompt", { text: "slow_tool 3" });
        await chat.next((event) => event.type === "tool_execution_start");
        let answered = false;
        const left = chat.client
          .request("leave_notice", notice("n1", "Stop at noon."))
          .then(() => (answered = true));
        // The person sees nothing of theirs waiting.
        expect((await chat.client.request("get_state", {})).queuedMessages).toMatchObject({
          steering: [],
        });
        expect(answered).toBe(false);
        await left;
        // The command ran to its end: it was not put into the background for this.
        const ran = chat.events.findIndex(
          ({ event }) =>
            event.type === "message_end" &&
            event.message.role === "toolResult" &&
            JSON.stringify(event.message.content).includes("slow-tool-done"),
        );
        expect(ran).toBeGreaterThan(0);
        expect(chat.events.findIndex(({ event }) => isNotice(event))).toBeGreaterThan(ran);
        await chat.next(resultOf("1"));
        expect(noticesIn(chat)).toBe(1);
      },
      60_000,
    );

    programTest(
      `${program.name}: Stop puts one that was not read yet into the chat, and gives it back to nobody's message box`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        await chat.client.request("prompt", { text: "stream_held" });
        await chat.next((event) => event.type === "message_update");
        const left = chat.client.request("leave_notice", notice("n1", "Stop at noon."));
        await chat.client.request("steer", { text: "mine" });
        expect(await chat.client.request("abort_and_restore_queue", {})).toEqual({
          steering: [{ text: "mine" }],
          followUp: [],
        });
        expect(await left).toEqual({});
        await chat.next((event) => event.type === "session_settled");
        expect(noticesIn(chat)).toBe(1);
        expect(chat.events.filter(({ event }) => event.type === "agent_start")).toHaveLength(1);
      },
      60_000,
    );
  }
});
