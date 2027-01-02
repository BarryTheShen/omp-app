import { expect, test } from "bun:test";
import { withAttached } from "@omp-app/contracts";
import type { PromptParams } from "@omp-app/contracts/chat-host";
import { withCommands } from "./commands";
import { forModel } from "./for-model";
import type { ChatMethods } from "./frame";
import { withFilePaths } from "./sent-files";

const CALL = { id: "1", sequence: 1, answer: () => undefined };
const SKILLS = [
  { name: "baking", description: "Bread and cakes", path: "/s/baking/SKILL.md", listed: true },
  { name: "secret-sauce", description: "By name only", path: "/s/sauce/SKILL.md", listed: false },
];

/** A chat's methods with the commands, and what was asked of the chat. */
function chat(more: ChatMethods = {}) {
  const asked: unknown[] = [];
  const failures: string[] = [];
  const methods = withCommands(
    {
      prompt: async ({ text }) => {
        asked.push(text);
        return { resultFollows: true };
      },
      ...more,
    },
    SKILLS,
    (reason) => failures.push(reason),
  );
  const say = (text: string) => methods.prompt?.({ text } as PromptParams, CALL);
  const listed = async () =>
    (await methods.get_available_commands?.({}, CALL))?.commands.map(({ name }) => name);
  return { asked, failures, say, listed };
}

test("the commands of a chat are each of the person's skills, and /compact where its harness can sum it up", async () => {
  expect(await chat().listed()).toEqual(["skill:baking", "skill:secret-sauce"]);
  const summed: unknown[] = [];
  const compact = async (params: unknown) => {
    summed.push(params);
    if (summed.length === 3) throw new Error("The chat is at work.");
    if (summed.length === 4) throw new DOMException("Stopped", "AbortError");
    return {};
  };
  const able = chat({ compact } as ChatMethods);
  expect(await able.listed()).toEqual(["compact", "skill:baking", "skill:secret-sauce"]);
  expect(await able.say("/compact")).toEqual({ resultFollows: false });
  expect(await able.say(" /compact the\nnames \n")).toEqual({ resultFollows: false });
  expect(summed).toEqual([{}, { customInstructions: "the\nnames" }]);
  await able.say("/compact");
  // Whoever stops one knows it.
  await able.say("/compact");
  await Bun.sleep(0);
  expect(able.failures).toEqual(["Could not summarize the chat. The chat is at work."]);
  expect(able.asked).toEqual([]);
});

test("any other message is one like any other, but for omp's command for its MCP servers", async () => {
  const { asked, say } = chat();
  for (const text of ["/compact", "/compactly", "/tmp is full", "/skill:baking a loaf"])
    expect(await say(text)).toEqual({ resultFollows: true });
  expect(asked).toEqual(["/compact", "/compactly", "/tmp is full", "/skill:baking a loaf"]);
  expect(say("/mcp list")).rejects.toThrow("This chat has no /mcp");
});

test("a message that names a skill tells the model to read it first, with the files sent along by their paths", () => {
  const file = "/chats/a.jsonl";
  const order = 'Use the skill "baking" for this: read `skill://baking` first, and do as it says.';
  expect(forModel("/skill:baking", file)).toBe(order);
  expect(forModel("/skill:baking a loaf\nby noon", file)).toBe(`${order}\n\na loaf\nby noon`);
  const sent = withAttached("a loaf", [{ name: "recipe.txt", size: "1 KB" }]);
  expect(forModel(`/skill:baking ${sent}`, file)).toBe(`${order}\n\n${withFilePaths(sent, file)}`);
  expect(forModel("what does /skill:baking do", file)).toBe("what does /skill:baking do");
});
