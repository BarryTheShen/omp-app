/**
 * omp's `/plan`, `/goal` and `/guided-goal` typed in the message box, on the chat host's own plan and goal controllers
 * (the runtime the host hands omp's built-in commands). Before, omp answered each with "… is not available in this mode."
 * End to end on the fake model provider, from source and compiled (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { type Chat, chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

const chats = chatHostChats();
afterEach(() => chats.stopAll(), 60_000);

/**
 * Sends `text` as a prompt and gives the command output it printed. A command answered on the spot says no result
 * follows; one that starts a turn (a goal's first turn) is waited for to its result.
 */
async function typed(chat: Chat, text: string): Promise<string> {
  const mark = chat.events.length;
  const answer = await chat.client.request("prompt", { text });
  if (answer.resultFollows) await chat.nextAfter(mark, (event) => event.type === "prompt_result");
  return chat.events
    .slice(mark)
    .flatMap(({ event }) => (event.type === "command_output" ? [event.text] : []))
    .join("\n");
}

async function toolNames(chat: Chat): Promise<string[]> {
  return (await chat.client.request("get_session_dump", {})).tools.map((tool) => tool.name);
}

/** The user messages the chat's file holds, as text. */
async function userTexts(chat: Chat): Promise<string[]> {
  const { entries } = await chat.client.request("get_entries", {});
  return entries.flatMap((entry) => {
    if (entry.type !== "message") return [];
    const message = entry.message as { role?: string; content?: unknown };
    if (message.role !== "user") return [];
    const content = message.content;
    if (typeof content === "string") return [content];
    if (!Array.isArray(content)) return [];
    return [
      content
        .filter((part): part is { type: "text"; text: string } => part?.type === "text")
        .map((part) => part.text)
        .join(""),
    ];
  });
}

describe("typed /plan and /goal on the chat host", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: /plan turns plan mode on and /plan off turns it off, and pages are told`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        const mark = chat.events.length;
        expect(await typed(chat, "/plan")).toContain("Plan mode on.");
        expect(await chat.client.request("get_plan_mode", {})).toMatchObject({ enabled: true });
        expect(
          chat.events
            .slice(mark)
            .some(({ event }) => event.type === "plan_mode_changed" && event.enabled === true),
        ).toBe(true);
        expect(await typed(chat, "/plan off")).toContain("Plan mode off.");
        expect(await chat.client.request("get_plan_mode", {})).toMatchObject({ enabled: false });
      },
      60_000,
    );

    programTest(
      `${program.name}: /goal starts a goal and sends its objective as the first turn; show, pause, resume and drop answer`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        expect(await typed(chat, "/goal")).toContain("Usage: /goal <objective>");

        await typed(chat, "/goal Ship the release");
        expect(await chat.client.request("goal", { op: "get" })).toMatchObject({
          goal: { objective: "Ship the release", status: "active" },
          state: { enabled: true },
        });
        expect(await userTexts(chat)).toContain("Ship the release");
        expect(await toolNames(chat)).toContain("goal");
        expect(await typed(chat, "/goal Another one")).toContain("already active");

        expect(await typed(chat, "/goal show")).toContain("Ship the release");
        expect(await typed(chat, "/goal pause")).toContain("Goal paused.");
        expect((await chat.client.request("goal", { op: "get" })).goal).toMatchObject({
          status: "paused",
        });
        expect(await toolNames(chat)).not.toContain("goal");
        expect(await typed(chat, "/goal resume")).toContain("Goal mode resumed.");
        expect(await typed(chat, "/goal drop")).toContain("Goal canceled.");
        expect((await chat.client.request("goal", { op: "get" })).state?.enabled ?? false).toBe(
          false,
        );
        expect(await toolNames(chat)).not.toContain("goal");
      },
      60_000,
    );

    programTest(
      `${program.name}: /guided-goal gives the agent the goal tool and starts the interview`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        expect(await toolNames(chat)).not.toContain("goal");
        const before = (await userTexts(chat)).length;
        const output = await typed(chat, "/guided-goal tidy the docs");
        expect(output).not.toContain("not available");
        expect(await toolNames(chat)).toContain("goal");
        const after = await userTexts(chat);
        expect(after.length).toBe(before + 1);
        expect(after.at(-1)).toContain("tidy the docs");
      },
      60_000,
    );
  }
});
