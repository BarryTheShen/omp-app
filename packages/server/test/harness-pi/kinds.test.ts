/** A pi chat's helpers of the kinds the person wrote: each has what its file gives it, no more, and has it still when woken. */
import { afterEach, expect } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { browserTools } from "../../src/chat-program/browser/tools";
import { PERSONS_FOLDER_VARIABLE } from "../../src/chat-program/persons-settings";
import { SubagentScanCache } from "../../src/modules/A1/sessions/subagent-cache";
import { collectSubagentTranscripts } from "../../src/modules/A1/sessions/subagents";
import { MadeServers, server, tool } from "./made-servers";
import { type Asked, isSummary, type Reply } from "./model";
import { endAll, entriesOf, type Given, place, test } from "./rig";

afterEach(endAll);

const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const last = ({ lines }: Asked): string => lines.at(-1) ?? "";
const wordsOf = ({ body }: Asked): string => JSON.stringify(body.messages);
const namesOf = ({ body: { tools = [] } }: Asked): string[] =>
  tools.map((tool) => tool.function.name).sort();
/** The chat's tool for them, as its model is told of it. */
const taskOf = ({ body: { tools = [] } }: Asked) =>
  tools.find((tool) => tool.function.name === "task")?.function as
    | { readonly name: string; readonly description: string }
    | undefined;
const levelOf = ({ body }: Asked) => (body as { reasoning_effort?: string }).reasoning_effort;
const ofHelper = ({ lines }: Asked): boolean => lines[1]?.startsWith("user look") === true;

/** The chat does what `user {…}` says; a helper calls what its last message names, and says what came of it. */
const answers = (asked: Asked): Reply => {
  const said = last(asked);
  const [, name, args] = /^user (?:look )?(\w+) (\{.*\})$/s.exec(said) ?? [];
  if (name !== undefined && args !== undefined) return call(name, JSON.parse(args));
  return { text: ofHelper(asked) ? `found, after ${said}` : "ok" };
};

const kind = (name: string, more: string, text = `You are the ${name}.`): string =>
  `---\nname: ${name}\ndescription: Does what a ${name} does\n${more}---\n${text}\n`;
const skill = (about: string): string => `---\ndescription: ${about}\n---\n${about}, at length.\n`;

type Place = Awaited<ReturnType<typeof place>>;

async function chatOf(
  files: Readonly<Record<string, string>>,
  given: Given = {},
  answer: (asked: Asked) => Reply = answers,
) {
  const at: Place = await place(answer);
  const own = join(at.root, "person");
  const put = async (more: Readonly<Record<string, string>>): Promise<void> => {
    for (const [path, text] of Object.entries(more)) await Bun.write(join(at.root, path), text);
  };
  await put(files);
  const all: Given = { ...given, env: { [PERSONS_FOLDER_VARIABLE]: own } };
  const start = (saved?: string) => at.start(all, saved);
  const chat = await start();
  return {
    at,
    chat,
    start,
    put,
    /** The chat has helpers work, and has heard what they found: what its `task` answered. */
    has: async (...tasks: object[]): Promise<string> => {
      await chat.say(`task ${JSON.stringify({ tasks })}`);
      const answered = at.model.asked.findLast(
        (asked) => !ofHelper(asked) && last(asked).startsWith("tool "),
      );
      return answered === undefined ? "" : last(answered);
    },
    of: () => at.model.asked.filter(ofHelper),
  };
}

const READS = ["fetch_content", "find", "get_search_content", "grep", "ls", "read"];

test("a helper of a kind has its instructions, model, level, tools, skills and servers, and stands in the app as one", async () => {
  const garden = server("garden", "ready", "Looks after a garden.");
  const mcp = new MadeServers({
    servers: [garden, server("bank", "ready", "Holds the money.")],
    tools: [tool("garden", "water"), tool("bank", "pay")],
  });
  const { at, chat, has, of } = await chatOf(
    {
      "work/.omp/agents/reader.md": kind(
        "reader",
        "model: [fake/none, 'fake/other:high']\ntools: [read, Grep, glob, find, lsp]\nskills: ['garden-*']\nmcp: [garden]\n",
      ),
      "person/agents/banker.md": kind("banker", "tools: [eval, bash]\nmcp: none\n"),
      "person/AGENTS.md": "Answer plainly.",
      "person/skills/garden-beans/SKILL.md": skill("How beans are kept"),
      "person/skills/money/SKILL.md": skill("How money is kept"),
    },
    { mcp, plugins: ["web"] },
  );
  await chat.ask("set_subagent_subscription", { level: "progress" });
  await has(
    { agent: "reader", task: 'look bash {"command":"touch made"}' },
    { agent: "banker", task: "look here" },
    { task: "look there" },
  );
  expect(taskOf(at.model.asked[0] as Asked)?.description).toEndWith(
    "\n- banker: Does what a banker does\n- reader: Does what a reader does",
  );
  // The program for some is missing in a container.
  const reads = READS.filter((name) => namesOf(at.model.asked[0] as Asked).includes(name));

  const by = (words: string) => of().filter(({ lines }) => lines[1]?.includes(words));
  const [reader, after] = by("touch made") as [Asked, Asked];
  expect(reader.body.model).toBe("other");
  expect(levelOf(reader)).toBe("high");
  expect(namesOf(reader)).toEqual([...reads, "tool_search"].sort());
  // What it was not given it has not, also where its model asks for it.
  expect(last(after)).toContain("bash not found");
  expect(await Bun.file(join(at.folder, "made")).exists()).toBeFalse();
  const told = wordsOf(reader);
  for (const words of ["You are the reader.", "Answer plainly.", "How beans are kept", "- garden:"])
    expect(told.split(words)).toHaveLength(2);
  for (const words of ["How money is kept", "- bank"]) expect(told).not.toContain(words);

  const [banker] = by("look here") as [Asked];
  expect(banker.body.model).toBe("m");
  const browser = browserTools({} as never).map(({ name }) => name);
  expect(namesOf(banker)).toEqual(["bash", ...browser].sort());
  expect(wordsOf(banker)).toContain("How money is kept");
  expect(wordsOf(banker)).not.toContain("garden:");
  // One of no kind is as ever.
  const [plain] = by("look there") as [Asked];
  expect(namesOf(plain)).toEqual(expect.arrayContaining([...reads, ...browser, "bash", "edit"]));
  expect(wordsOf(plain)).not.toContain("You are the");

  const started = chat.events.flatMap((event) =>
    event.type === "subagent_lifecycle" && event.payload.status === "started"
      ? [`${event.payload.agent} ${event.payload.agentSource}`]
      : [],
  );
  expect(started.sort()).toEqual(["banker user", "helper bundled", "reader project"]);
  const progress = chat.events.flatMap((event) =>
    event.type === "subagent_progress" && event.payload.agent === "reader"
      ? [event.payload.progress.resolvedModel]
      : [],
  );
  expect(new Set(progress)).toEqual(new Set(["fake/other:high"]));
  const cache = new SubagentScanCache({
    onError: (error) => {
      throw error;
    },
  });
  const { subagents } = await collectSubagentTranscripts(chat.file, async () => "free", cache);
  expect(subagents.map(({ agent }) => agent).sort()).toEqual(["banker", "helper", "reader"]);
  const card = (await entriesOf(chat.file)).find(
    ({ message }) => message?.role === "toolResult" && message.toolName === "task",
  );
  expect(card.message.details.progress).toMatchObject([
    { agent: "reader", agentSource: "project" },
    { agent: "banker", agentSource: "user" },
    { agent: "helper", agentSource: "bundled" },
  ]);
});

test("a kind the person is signed in to no model of asks the chat's, and the call says so; the model the chat names comes first", async () => {
  const { has, of } = await chatOf({
    "person/agents/far.md": kind("far", "model: 'far/one:high, far/two'\nthinkingLevel: low\n"),
    "person/agents/near.md": kind("near", "model: other\nthinkingLevel: low\n"),
  });
  expect(await has({ agent: "far", task: "look far", name: "Far" })).toContain(
    "\nFar asks this chat's model: the user is signed in to none that far is to have (far/one:high, far/two).",
  );
  expect(of()[0]?.body.model).toBe("m");
  expect(await has({ agent: "near", task: "look near" })).not.toContain("asks this chat's model");
  expect(of()[1]?.body.model).toBe("other");
  expect(levelOf(of()[1] as Asked)).toBe("low");
  await has({ agent: "far", task: "look closer", model: "fake/other:medium" });
  expect(of()[2]?.body.model).toBe("other");
  expect(levelOf(of()[2] as Asked)).toBe("medium");
});

test("a kind that is not there, or that the settings turned off, begins no helper; where there are none, none is asked for", async () => {
  const { at, chat, start, has, of } = await chatOf({
    "person/agents/on.md": kind("on", ""),
    "person/agents/off.md": kind("off", ""),
    "work/.omp/config.yml": "task: { disabledAgents: [off] }",
  });
  for (const agent of ["off", "nobody"])
    expect(await has({ task: "look here" }, { agent, task: "look there" })).toBe(
      `tool There is no kind of helpers "${agent}". There are: on.`,
    );
  expect(of()).toEqual([]);
  await chat.end();
  await rm(join(at.root, "person"), { recursive: true });
  const next = await start();
  await next.say("hello");
  const said = JSON.stringify(taskOf(at.model.asked.at(-1) as Asked));
  expect(said).not.toContain("kinds of helpers");
  expect(said).not.toContain('"agent"');
});

test("a helper is woken as the kind it was, also under the next program and after its summary; not at all once its kind is gone", async () => {
  const mcp = new MadeServers({ servers: [server("bank")], tools: [tool("bank", "pay")] });
  const { at, chat, start, put, has, of } = await chatOf(
    {
      "person/agents/reader.md": kind(
        "reader",
        "model: fake/other:high\ntools: [read]\nskills: []\nmcp: none\n",
      ),
      "person/skills/money/SKILL.md": skill("How money is kept"),
    },
    { mcp, settings: { compaction: { keepRecentTokens: 1 } } },
    (asked) => {
      if (isSummary(asked.lines)) return { text: "in short" };
      return last(asked) === "user and long" ? { text: "long", tokens: 95_000 } : answers(asked);
    },
  );
  await has({ agent: "reader", task: "look here", name: "Reader" });
  await chat.end();
  const second = await start(chat.file);
  await second.ask("wake_subagent", { subagentId: "Reader", message: "and long" });
  await second.settled();
  const [first, woken] = of() as [Asked, Asked];
  expect(woken.body.messages.slice(0, first.body.messages.length)).toEqual(
    first.body.messages as never,
  );
  expect(woken.body.tools).toEqual(first.body.tools as never);
  expect(at.model.asked.some(({ lines }) => isSummary(lines))).toBeTrue();
  await second.end();

  const third = await start(chat.file);
  await third.ask("set_subagent_subscription", { level: "progress" });
  await third.ask("wake_subagent", { subagentId: "Reader", message: "after it" });
  await third.settled();
  const after = at.model.asked.find((asked) => last(asked) === "user after it") as Asked;
  expect(after.lines.join("\n")).toContain("in short");
  expect(namesOf(after)).toEqual(namesOf(first));
  expect(after.body.model).toBe("other");
  expect(levelOf(after)).toBe("high");
  expect(wordsOf(after)).toContain("You are the reader.");
  expect(wordsOf(after)).not.toContain("How money is kept");
  expect(
    third.events.flatMap((event) =>
      event.type === "subagent_lifecycle" ? [event.payload.agent] : [],
    ),
  ).toEqual(["reader", "reader"]);
  await third.end();

  await rm(join(at.root, "person/agents/reader.md"));
  await put({ "person/agents/other.md": kind("other", "") });
  const fourth = await start(chat.file);
  const { length } = at.model.asked;
  await expect(
    fourth.ask("wake_subagent", { subagentId: "Reader", message: "once more" }),
  ).rejects.toThrow('There is no kind of helpers "reader". There are: other.');
  expect(at.model.asked).toHaveLength(length);
});

test("a kind that was given less since has less when a helper of it is woken: its servers too", async () => {
  const mcp = new MadeServers({ servers: [server("bank")], tools: [tool("bank", "pay")] });
  const files = (more: string) => ({
    "person/agents/banker.md": kind("banker", `tools: [read, bash]\n${more}`),
  });
  const { chat, start, put, has, of } = await chatOf(files("mcp: [bank]\n"), { mcp });
  await has({ agent: "banker", task: 'look tool_search {"query":"pay"}', name: "Banker" });
  const pay = 'mcp__bank_pay {"word":"it"}';
  await chat.ask("wake_subagent", { subagentId: "Banker", message: pay });
  await chat.settled();
  expect(last(of().at(-1) as Asked)).toBe("tool did it");
  expect(namesOf(of().at(-1) as Asked)).toContain("mcp__bank_pay");
  await chat.end();
  await put({ "person/agents/banker.md": kind("banker", "tools: [read]\nmcp: none\n") });
  const next = await start(chat.file);
  await next.ask("wake_subagent", { subagentId: "Banker", message: pay });
  await next.settled();
  expect(namesOf(of().at(-1) as Asked)).toEqual(["ls", "read"]);
  expect(wordsOf(of().at(-1) as Asked)).not.toContain("- bank");
  expect(last(of().at(-1) as Asked)).toContain("mcp__bank_pay not found");
  expect(mcp.calls).toHaveLength(1);
});
