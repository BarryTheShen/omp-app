/** What a pi chat knows of the person: what they wrote for their chats and what was remembered of others. */
import { afterEach, expect } from "bun:test";
import { join } from "node:path";
import { PERSONS_FOLDER_VARIABLE } from "../../src/chat-program/persons-settings";
import { type MemoryStandIn, memoryServer } from "../../src/test-fixtures/memory-server";
import type { Reply } from "./model";
import { asksTheSame, endAll, entriesOf, type Given, place, test } from "./rig";

let memory: MemoryStandIn | undefined;
afterEach(async () => {
  await endAll();
  await memory?.stop();
  memory = undefined;
});

/** Calls the tool a message names, and says the words of all others back. */
const calling = ({ lines }: { readonly lines: readonly string[] }): Reply => {
  const last = lines.at(-1) ?? "";
  const [, name, args] = /^user (\w+) (\{.*\})$/s.exec(last) ?? [];
  if (name !== undefined && args !== undefined)
    return { calls: [{ name, args: JSON.parse(args) }] };
  return { text: `re: ${last}` };
};

/** A chat's folders with the person's own beside them, which hold these files. */
async function known(files: Record<string, string>) {
  const at = await place(calling);
  const own = join(at.root, "person");
  for (const [path, text] of Object.entries(files))
    await Bun.write(path.startsWith("work/") ? join(at.root, path) : join(own, path), text);
  await Bun.write(join(at.folder, ".git/HEAD"), "ref: refs/heads/main\n");
  const given: Given = { env: { [PERSONS_FOLDER_VARIABLE]: own } };
  return { ...at, own, given };
}

const skill = (description: string, more = "") =>
  `---\ndescription: ${description}\n${more}---\nIts own words.\n`;

test("pi is told what the person wrote, and reads a skill by its name", async () => {
  const at = await known({
    "AGENTS.md": "Answer plainly.",
    "RULES.md": "Never shout.",
    "skills/garden/SKILL.md": skill("How the garden is kept"),
    "skills/garden/plan.md": "Beans first.",
    "skills/quiet/SKILL.md": skill("Not to be listed", "hide: true\n"),
    "work/AGENTS.md": "This is the garden's folder.",
  });
  const chat = await at.start(at.given);
  await chat.say('read {"path":"skill://garden/plan.md"}');
  await chat.say('read {"path":"skill://quiet"}');
  await chat.say('read {"path":"skill://gardn"}');
  const told = JSON.stringify(at.model.asked[0]?.body.messages[0]);
  const order = ["Answer plainly.", "garden's folder.", "Never shout.", "How the garden is kept"];
  const places = order.map((words) => told.indexOf(words));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(told).not.toContain("Not to be listed");
  const results = at.model.asked.flatMap(({ lines }) => lines.at(-1)?.match(/^tool .*/s) ?? []);
  expect(results[0]).toBe("tool Beans first.");
  expect(results[1]).toContain("Its own words.");
  expect(results[2]).toContain("garden");
  expect(results[2]).toContain("gardn");

  // The person names one: what they typed is an order to the model, and is told as that again.
  const { commands } = await chat.ask("get_available_commands", {});
  expect(commands.map(({ name }) => name)).toEqual(["compact", "skill:garden", "skill:quiet"]);
  const ordered = 'user Use the skill "garden" for this: read `skill://garden` first';
  const asked = await asksTheSame(at, chat, at.given, "/skill:garden the beans");
  expect(asked.at(-1)).toStartWith(ordered);
  expect(asked.at(-1)).toEndWith("the beans");
  expect((await asksTheSame(at, chat, at.given, "still there?")).at(-3)).toStartWith(ordered);
});

test("pi and its helpers have the person's SYSTEM.md in place of pi's first words, and their rules, each those for it", async () => {
  const rule = (head: string, body: string) => `---\n${head}\n---\n${body}\n`;
  const at = await known({
    "SYSTEM.md": "You keep the garden.",
    "work/.omp/rules/water.md": rule("description: How to water\nglobs: '*.pond'", "At dawn."),
    "work/.omp/rules/always.md": rule("alwaysApply: true", "Shut the gate."),
    "work/.omp/rules/chat.md": rule("alwaysApply: true\nagents: main", "Greet the user."),
    "work/.omp/rules/some.md": rule("description: How to help\nagents: sub", "Quietly."),
  });
  const chat = await at.start(at.given);
  const water = join(at.folder, ".omp/rules/water.md");
  await chat.say(`read ${JSON.stringify({ path: water })}`);
  expect(at.model.asked.at(-1)?.lines.at(-1)).toContain("At dawn.");
  await chat.say('task {"tasks":[{"task":"look around"}]}');
  await chat.settled();
  const told = (whose: (first: string) => boolean): string =>
    JSON.stringify(
      at.model.asked.find(({ lines }) => whose(lines[1] ?? ""))?.body.messages[0]?.content,
    );
  const chats = told((first) => first.startsWith("user read"));
  const helpers = told((first) => first === "user look around");
  for (const each of [chats, helpers]) {
    expect(each).toContain("You keep the garden.");
    expect(each).toContain(`- water (*.pond): How to water (${water})`);
    expect(each).not.toContain("At dawn.");
    expect(each).toContain("Shut the gate.");
  }
  expect(chats).not.toContain("You are a coding agent");
  expect(chats).toContain("Greet the user.");
  expect(chats).not.toContain("How to help");
  expect(helpers).toContain("You help a coding agent");
  expect(helpers).not.toContain("Greet the user.");
  expect(helpers).toContain("- some: How to help (");
});

test("pi is given what is remembered with the first message, keeps it, and searches and stores by itself", async () => {
  memory = memoryServer([{ text: "Likes tea", mentioned_at: "2026-01-02" }]);
  const at = await known({
    "config.yml": `memory: { backend: hindsight }\nhindsight: { apiUrl: "${memory.url}", retainMode: last-turn, retainEveryNTurns: 2 }\n`,
  });
  const chat = await at.start(at.given);
  await chat.say("What do I drink?");
  const [, ...first] = at.model.asked[0]?.lines ?? [];
  expect(first).toHaveLength(2);
  expect(first).toContain("user What do I drink?");
  expect(first.find((line) => line.includes("<memories>"))).toContain("- Likes tea (2026-01-02)");
  const kept = (await entriesOf(chat.file)).filter(({ type }) => type === "custom_message");
  expect(kept).toMatchObject([{ customType: "memory", display: false }]);
  await chat.say('recall {"query":"drinks"}');
  expect(at.model.asked.at(-1)?.lines.at(-1)).toContain("Found 1 relevant memory");
  await chat.say('retain {"items":[{"content":"Bought a kettle"}]}');
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("tool 1 memory queued.");
  await chat.say('reflect {"query":"What do I like?"}');
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("tool It is so.");
  expect(memory.asked.filter(({ path }) => path.endsWith("/recall"))).toHaveLength(2);
  expect(memory.stored().map(({ content }) => content)).toContain("Bought a kettle");
  expect(memory.stored().some(({ content }) => content.includes("What do I drink?"))).toBe(true);
  // It is what was remembered then, whatever is now.
  memory.says([]);
  const again = await asksTheSame(at, chat, at.given, "still there?");
  expect(again.filter((line) => line.startsWith("user <memories>"))).toHaveLength(1);
});
