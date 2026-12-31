/**
 * omp's `/reload` in the app: the chat's extensions start anew from their files (omp 19.8.15), and what the ones before
 * put on show goes with them. Runs from source and compiled (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { type Chat, chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

const chats = chatHostChats();
afterEach(() => chats.stopAll(), 60_000);

/** An extension with a command, a status of its own and rows for the `@` menu, all of one word. */
const extension = (word: string): string => `export default function words(pi) {
  pi.registerCommand("say-word", { description: "Says its word", handler: async (_args, ctx) => ctx.ui.notify("word: ${word}") });
  pi.on("session_start", async (_event, ctx) => {
    ctx.ui.setStatus("${word}", "ready");
    ctx.ui.addAutocompleteProvider((current) => ({
      ...current,
      async getSuggestions(lines, line, col, signal) {
        const at = /@w$/.exec(lines[line].slice(0, col));
        const below = at ? await current.getSuggestions(lines, line, col, signal) : null;
        return { prefix: "@w", items: [...(below?.items ?? []), { value: "${word}", label: "${word}" }] };
      },
      applyCompletion: (lines, line, col) => ({ lines, cursorLine: line, cursorCol: col }),
    }));
  });
}
`;

const says = (text: string) => (event: ChatEvent) =>
  event.type === "command_output" && event.text.includes(text);

async function words(chat: Chat): Promise<readonly string[]> {
  const { items } = await chat.client.request("extension_completions", { text: "@w", caret: 2 });
  return items.map((item) => item.label);
}

describe("reloading a chat's extensions", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: at rest, the changed extension takes the place of the one before, with all it had put on show`,
      async () => {
        const options = {
          agentFiles: { "extensions/words.ts": extension("one") },
          nativeDiscovery: true,
        };
        const folders = await chats.prepare(options);
        const chat = await chats.start(command, { folders });
        await chat.client.hello;
        await chat.next((event) => event.type === "ui_status" && event.statusText === "ready");
        expect(await words(chat)).toEqual(["one"]);

        await writeFile(join(folders.agentDir, "extensions/words.ts"), extension("two"));
        const mark = chat.events.length;
        await chat.client.request("prompt", { text: "/reload" });
        await chat.nextAfter(mark, says("Reloaded"));
        expect(await words(chat)).toEqual(["two"]);
        const statuses = chat.events
          .slice(mark)
          .flatMap(({ event }) =>
            event.type === "ui_status" ? [[event.statusKey, event.statusText]] : [],
          );
        expect(statuses).toEqual([
          ["one", undefined],
          ["two", "ready"],
        ]);
        await chat.client.request("prompt", { text: "/say-word" });
        await chat.nextAfter(
          mark,
          (event) => event.type === "ui_notify" && event.message === "word: two",
        );
      },
      90_000,
    );

    programTest(
      `${program.name}: while the chat works, it waits for the reply, and the chat goes on after it`,
      async () => {
        const folders = await chats.prepare();
        const chat = await chats.start(command, { folders });
        await chat.client.hello;
        await chat.client.request("prompt", { text: "stream_held" });
        await chat.next(
          (event) => event.type === "message_start" && event.message.role === "assistant",
        );
        const mark = chat.events.length;
        await chat.client.request("prompt", { text: "/reload", streamingBehavior: "steer" });
        await chat.nextAfter(mark, says("Reload queued"));
        await writeFile(join(folders.agentDir, "release-held-reply"), "");
        await chat.nextAfter(mark, says("Reloaded"));
        const types = chat.events.slice(mark).map(({ event }) => event);
        expect(types.findIndex((event) => event.type === "agent_end")).toBeLessThan(
          types.findIndex(says("Reloaded")),
        );
        const after = chat.events.length;
        await chat.client.request("prompt", { text: "say hello" });
        await chat.nextAfter(
          after,
          (event) => event.type === "message_end" && event.message.role === "assistant",
        );
      },
      90_000,
    );
  }
});
