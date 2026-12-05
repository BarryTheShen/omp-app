/**
 * The usage pause's provider holds in the chat host (#108), end to end on the fake model provider: a new subagent on a
 * held provider is refused with the hold's sentence, and a running one holds at its next tool call, past omp's default
 * 30-second cut-off for a `tool_call` hook, until the hold ends. Runs from source and compiled (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

const chats = chatHostChats();
afterEach(() => chats.stopAll(), 60_000);

const HELD = "HOLD_PROBE: the usage pause holds fake for this chat.";

const lifecycle = (status: string) => (event: ChatEvent) =>
  event.type === "subagent_lifecycle" && event.payload.status === status;

/** How many tool calls the subagent's transcript holds so far. */
function toolCalls(messages: readonly unknown[]): number {
  return (JSON.stringify(messages).match(/"type":"toolCall"/g) ?? []).length;
}

describe("the chat host's provider holds", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: a subagent on a held provider is not started, and the main agent reads why`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        await chat.client.request("set_subagent_subscription", { level: "progress" });
        expect(
          await chat.client.request("set_provider_holds", {
            holds: [{ providerId: "fake", reason: HELD }],
          }),
        ).toEqual({});
        await chat.client.request("prompt", { text: "spawn_subagent" });
        // The fake model starts it as a background job: the refusal reaches the main agent as the job's result, which
        // can come after the turn that started it ended.
        const refused = `${HELD} The subagent was not started.`;
        await chat.next((event) => JSON.stringify(event).includes(refused));
        expect(chat.events.some(({ event }) => lifecycle("started")(event))).toBe(false);
        expect(JSON.stringify(chat.events)).not.toContain("Nested probe completed.");
      },
      90_000,
    );

    programTest(
      `${program.name}: a running subagent on a held provider waits at its next tool call until the hold ends`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        await chat.client.request("set_subagent_subscription", { level: "progress" });
        await chat.client.request("prompt", { text: "spawn_steerable_subagent" });
        const started = await chat.next(lifecycle("started"));
        const id = started.type === "subagent_lifecycle" ? started.payload.id : "";
        const read = async () =>
          (await chat.client.request("get_subagent_messages", { subagentId: id })).messages;
        // It is taking its one-second steps.
        const before = toolCalls(await read());
        await Bun.sleep(2_500);
        expect(toolCalls(await read())).toBeGreaterThan(before);

        await chat.client.request("set_provider_holds", {
          holds: [{ providerId: "fake", reason: HELD }],
        });
        // The step under way finishes; the next waits. Past omp's 30 s hook cut-off it still waits, without an error.
        await Bun.sleep(2_000);
        const held = toolCalls(await read());
        await Bun.sleep(33_000);
        const after = await read();
        expect(toolCalls(after)).toBe(held);
        expect(JSON.stringify(after)).not.toContain("timed out");

        await chat.client.request("set_provider_holds", { holds: [] });
        await Bun.sleep(2_500);
        expect(toolCalls(await read())).toBeGreaterThan(held);
        await chat.client.request("steer_subagent", {
          subagentId: id,
          message: "steer_probe: you can stop",
        });
        await chat.next(lifecycle("completed"));
      },
      120_000,
    );
  }
});
