/**
 * What omp's chat writes for another that goes on from it (`sum_up_for_another`), end to end on the fake model provider:
 * its model's answer to the ask, with the chat's last messages, also while a reply runs; nothing of it stands in the
 * chat. Runs from source and compiled (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

const chats = chatHostChats();
/** The fake model's. */
const SUMMARY = "## Goal\nGo on with the fake chat.";
afterEach(() => chats.stopAll(), 60_000);

describe("a chat summed up for another", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;

    programTest(
      `${program.name}: its model writes the summary beside the chat, at rest and while a reply runs`,
      async () => {
        const chat = await chats.start(program.command ?? []);
        await chat.client.hello;
        expect(await chat.client.request("sum_up_for_another", {})).toEqual({
          summary: null,
          last: "",
        });
        await chat.client.request("prompt", { text: "How many nails?" });
        await chat.next((event) => event.type === "session_settled");
        // (What the answer cost is written down there, as omp does for whatever it asks a model beside a chat.)
        const said = async () =>
          (await chat.client.request("get_entries", {})).entries.filter(
            ({ type }) => (type as string) !== "model_usage",
          );
        const before = await said();
        const written = await chat.client.request("sum_up_for_another", {});
        expect(written.summary).toBe(SUMMARY);
        expect(written.problem).toBeUndefined();
        expect(written.last).toContain("How many nails?");
        expect(written.last).toContain("pong");
        expect(await said()).toEqual(before);

        const mark = chat.events.length;
        await chat.client.request("prompt", { text: "stream_steady" });
        await chat.nextAfter(mark, (event) => event.type === "message_update");
        const during = await chat.client.request("sum_up_for_another", {});
        expect(during.summary).toBe(SUMMARY);
        expect(during.last).toContain("stream_steady");
        expect((await chat.client.request("get_state", {})).isStreaming).toBe(true);
        await chat.client.request("abort", {});
      },
      90_000,
    );
  }
});
