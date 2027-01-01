/**
 * A pi chat's helpers: they work beside the chat, tell it by themselves what they found, are written to, stopped and woken,
 * by the chat and from the app, and stand in the app as a chat's helpers do.
 */
import { afterEach, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatEvent, JobRow } from "@omp-app/contracts/chat-host";
import { browserTools } from "../../src/chat-program/browser/tools";
import { PERSONS_FOLDER_VARIABLE } from "../../src/chat-program/persons-settings";
import { Spending } from "../../src/harness/spending";
import { SubagentScanCache } from "../../src/modules/A1/sessions/subagent-cache";
import { collectSubagentTranscripts } from "../../src/modules/A1/sessions/subagents";
import { MadeServers, server, tool } from "./made-servers";
import { type Asked, isSummary, type Reply } from "./model";
import { asksTheSame, endAll, entriesOf, type Given, place, test, until } from "./rig";

afterEach(endAll);

/** Long enough for whatever would come. */
const QUIET_MS = 700;
const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const last = ({ lines }: Asked): string => lines.at(-1) ?? "";
const tasks = (...all: string[]) => ({ tasks: all.map((task) => ({ task })) });
const namesOf = ({ body: { tools = [] } }: Asked): string[] =>
  tools.map((tool) => tool.function.name);
const wordsOf = ({ body }: Asked): string => JSON.stringify(body.messages);
/** Whether a helper asks, and not the chat. */
const ofHelper = ({ lines }: Asked): boolean => lines[1]?.startsWith("user look ") === true;

/**
 * A helper looks somewhere: it waits for a file by that name, then says what it saw. The chat does what `user {…}` says,
 * and answers everything else.
 */
const looking = (asked: Asked): Reply => {
  const said = last(asked);
  const [, where] = /^user look (\w+)/.exec(said) ?? [];
  if (where !== undefined) {
    const wait = `touch ${where}-began; until [ -e ${where} ]; do sleep 0.02; done; echo seen`;
    return { ...call("bash", { command: wait }), tokens: 100 };
  }
  if (ofHelper(asked)) return { text: `all is well, after ${said}`, tokens: 200 };
  const [, name, args] = /^user (\w+) (\{.*\})$/.exec(said) ?? [];
  if (name !== undefined && args !== undefined) return call(name, JSON.parse(args));
  return { text: "ok" };
};

const told = (events: readonly ChatEvent[]) => ({
  /** Who worked after each start and end, and who had ended. */
  helpers: events.flatMap((event) =>
    event.type === "helpers"
      ? [[...event.working, ...event.ended.map(({ id, status }) => `${id} ${status}`)].join(", ")]
      : [],
  ),
  ends: events.flatMap((event) =>
    event.type === "subagent_lifecycle" ? [`${event.payload.id} ${event.payload.status}`] : [],
  ),
  progress: events.flatMap((event) =>
    event.type === "subagent_progress" ? [event.payload.progress] : [],
  ),
});

/** The transcripts as the server lists them, each with the end the app shows for it (`endedAgent.ts`). */
const listed = async (file: string) =>
  (
    await collectSubagentTranscripts(
      file,
      async () => "free",
      new SubagentScanCache({
        onError: (error) => {
          throw error;
        },
      }),
    )
  ).subagents.map(
    ({ agentId, recordedStatus, status }) => `${agentId} ${recordedStatus ?? status}`,
  );

type Place = Awaited<ReturnType<typeof place>>;

async function chatOf(
  answer: (asked: Asked) => Reply = looking,
  given: Given | ((at: Place) => Promise<Given>) = {},
) {
  const at = await place(answer);
  const chat = await at.start(typeof given === "function" ? await given(at) : given);
  const beside = chat.file.replace(/\.jsonl$/, "");
  return {
    at,
    chat,
    beside,
    transcript: (id: string) => join(beside, `${id}.jsonl`),
    began: (where: string) => until(() => existsSync(join(at.folder, `${where}-began`))),
    /** What a helper waits for. */
    show: (where: string) => Bun.write(join(at.folder, where), ""),
    /** The chat calls a tool of its own, and its run is over. */
    calls: async (name: string, args: object) => {
      await chat.ask("prompt", { text: `${name} ${JSON.stringify(args)}` });
      await until(async () => !(await chat.ask("get_state", {})).isStreaming);
    },
    /** The chat's own requests. */
    own: () => at.model.asked.filter((asked) => !ofHelper(asked)),
    of: () => at.model.asked.filter(ofHelper),
  };
}

test("a helper works on beside the chat, whose turn is over; what it found begins the next one, and it is in the app's list", async () => {
  const { at, chat, transcript, began, show, calls, own } = await chatOf();
  expect(await chat.ask("set_subagent_subscription", { level: "progress" })).toEqual({
    level: "progress",
  });
  await calls("task", { ...tasks("look around"), context: "It is night." });
  await began("around");
  expect(own()).toHaveLength(2);
  expect(last(own()[1] as Asked)).toStartWith("tool Started LookAround.");
  expect(at.model.asked.find(ofHelper)?.lines).toEqual([
    "system",
    "user look around\n\nIt is night.",
  ]);
  expect(await chat.ask("get_state", {})).toMatchObject({
    isStreaming: false,
    isSettled: false,
    hasPendingAsyncWork: true,
  });
  const sessionFile = transcript("LookAround");
  const { subagents } = await chat.ask("get_subagents", {});
  expect(subagents).toMatchObject([
    {
      id: "LookAround",
      agent: "task",
      status: "running",
      description: "look around",
      sessionFile,
      parentToolCallId: expect.any(String),
      progress: {
        currentTool: "bash",
        toolCount: 0,
        contextTokens: 101,
        contextWindow: 100_000,
        resolvedModel: "fake/m",
      },
    },
  ]);
  // The chat goes on meanwhile, and its Stop is not the helper's.
  await chat.ask("prompt", { text: "and you?" });
  await until(() => own().length === 3);
  await chat.ask("abort", {});
  await show("around");
  await chat.settled();
  expect(last(own().at(-1) as Asked)).toBe(
    'user <task-result id="LookAround" status="completed">\nall is well, after tool seen\n\n</task-result>',
  );
  expect(chat.events.filter(({ type }) => type === "session_settled")).toHaveLength(1);
  expect(await chat.ask("get_subagents", {})).toEqual({ subagents: [] });
  const { helpers, ends, progress } = told(chat.events);
  expect(helpers).toEqual(["LookAround", "LookAround completed"]);
  expect(ends).toEqual(["LookAround started", "LookAround completed"]);
  expect(progress.at(-1)).toMatchObject({ toolCount: 1, recentTools: [{}], contextTokens: 201 });
  expect(progress.at(-1)?.cost).toBeGreaterThan(0);
  // Whatever the app asked to hear, its server hears what each reply used.
  expect(chat.events.filter(({ type }) => type === "subagent_spend")).toMatchObject([
    { provider: "fake", tokens: 101 },
    { provider: "fake", tokens: 201 },
  ]);
  // Four of the chat's own and two of the helper's.
  expect(await new Spending().of(chat.file)).toMatchObject({ subagents: 1, requests: 6 });

  expect(await listed(chat.file)).toEqual(["LookAround completed"]);
  const { entries, messages, nextByte } = await chat.ask("get_subagent_messages", {
    subagentId: "LookAround",
  });
  expect(entries).toEqual(await entriesOf(sessionFile));
  expect(messages).toMatchObject([
    { role: "user" },
    { role: "assistant" },
    {
      toolName: "bash",
      content: [{ text: "seen\n" }],
      details: { wallTimeMs: expect.any(Number) },
    },
    { role: "assistant" },
  ]);
  expect(
    await chat.ask("get_subagent_messages", { sessionFile, fromByte: nextByte }),
  ).toMatchObject({ entries: [], messages: [] });
  await expect(
    chat.ask("get_subagent_messages", { sessionFile: join(at.folder, "LookAround.jsonl") }),
  ).rejects.toThrow("no transcript of this chat");

  // The notice is one row of the app's, of its own kind.
  const notice = (await entriesOf(chat.file)).find(({ type }) => type === "custom_message");
  expect(notice).toMatchObject({
    customType: "async-result",
    display: true,
    details: { jobs: [{ type: "task", jobId: "LookAround", status: "completed" }] },
  });
  // A server that takes the chat over is told who ended.
  chat.events.length = 0;
  await chat.ask("replay_live", {});
  expect(told(chat.events).helpers).toEqual(["LookAround completed"]);
});

test("helpers stand among the chat's jobs: those that work or wait, then those that ended, a woken one once", async () => {
  const { chat, began, show, calls } = await chatOf();
  const jobs = async () => (await chat.ask("get_jobs", {})).jobs;
  expect(await jobs()).toEqual({ running: [], recent: [] });
  await calls("task", tasks("look left", "look right"));
  await Promise.all([began("left"), began("right")]);
  const row = (id: string, status: JobRow["status"]): JobRow => ({
    id,
    type: "task",
    status,
    label: id,
    startTime: expect.any(Number),
    agentId: id,
    own: true,
  });
  expect(await jobs()).toEqual({
    running: [row("LookLeft", "running"), row("LookRight", "running")],
    recent: [],
  });
  await show("left");
  await until(async () => (await jobs())?.running.length === 1);
  await chat.ask("cancel_subagent", { subagentId: "LookRight" });
  await until(async () => (await jobs())?.running.length === 0);
  const ended = (id: string, status: JobRow["status"]) => ({
    ...row(id, status),
    endTime: expect.any(Number),
  });
  expect((await jobs())?.recent).toEqual([
    ended("LookRight", "cancelled"),
    ended("LookLeft", "completed"),
  ]);
  expect((await chat.ask("get_jobs", { recentLimit: 1 })).jobs?.recent).toHaveLength(1);
  await chat.settled();
  await calls("subagent_tell", { id: "LookRight", message: "look on" });
  const again = await jobs();
  expect([...(again?.running ?? []), ...(again?.recent ?? [])].map(({ id }) => id).sort()).toEqual([
    "LookLeft",
    "LookRight",
  ]);
});

test("a chat that was stopped stays at rest: what a helper found meanwhile is read with the next message", async () => {
  const { at, chat, began, show, calls, own } = await chatOf((asked) =>
    last(asked) === "user talk" ? { text: "long", after: 30_000 } : looking(asked),
  );
  await calls("task", tasks("look around"));
  await began("around");
  await chat.ask("prompt", { text: "talk" });
  await until(() => own().length === 3);
  await show("around");
  await until(async () => (await chat.ask("get_subagents", {})).subagents.length === 0);
  await chat.ask("abort", {});
  await chat.settled();
  await Bun.sleep(QUIET_MS);
  expect(own()).toHaveLength(3);
  const { lines } = (await asksTheSame(at, chat, {}, "and?")) && (own().at(-1) as Asked);
  expect(lines.slice(-3)).toEqual([
    "user talk",
    'user <task-result id="LookAround" status="completed">\nall is well, after tool seen\n\n</task-result>',
    "user and?",
  ]);
});

test("a chat at work reads what its helpers found at its next step, those that ended together in one message", async () => {
  const { at, chat, began, show, own } = await chatOf((asked) =>
    last(asked).startsWith("tool Started")
      ? call("bash", { command: "until [ -e on ]; do sleep 0.02; done; echo on" })
      : looking(asked),
  );
  await chat.ask("prompt", { text: `task ${JSON.stringify(tasks("look left", "look right"))}` });
  await Promise.all([began("left"), began("right")]);
  await Promise.all([show("left"), show("right")]);
  await until(async () => (await chat.ask("get_subagents", {})).subagents.length === 0);
  await show("on");
  await chat.settled();
  expect(own()).toHaveLength(3);
  const [result, notice] = (own()[2] as Asked).lines.slice(-2);
  expect(result).toBe("tool on\n");
  expect(notice).toContain('<task-result id="LookLeft" status="completed">');
  expect(notice).toContain('<task-result id="LookRight" status="completed">');
  expect(at.model.asked).toHaveLength(7);
});

test("the chat writes to a helper that works, wakes one that is done, and stops one; from the app the same", async () => {
  const { at, chat, began, show, calls, own, of } = await chatOf();
  const tell = (message: string) => calls("subagent_tell", { id: "LookAround", message });
  await calls("task", tasks("look around"));
  await began("around");
  await tell("/and look up");
  expect(last(own().at(-1) as Asked)).toBe("tool LookAround reads it at its next step.");
  await chat.ask("steer_subagent", { subagentId: "LookAround", message: "and down" });
  await show("around");
  await chat.settled();
  expect(of()[1]?.lines.slice(-3)).toEqual(["tool seen\n", "user /and look up", "user and down"]);

  await tell("what else");
  expect((own().at(-1) as Asked).lines).toContain("tool LookAround works again.");
  await chat.settled();
  expect(of()[2]?.lines.slice(-2)).toEqual([
    "assistant all is well, after user and down",
    "user what else",
  ]);
  expect(last(own().at(-1) as Asked)).toContain("all is well, after user what else");
  await chat.ask("wake_subagent", { subagentId: "LookAround", message: "look left" });
  await began("left");
  expect(await chat.ask("cancel_subagent", { subagentId: "LookAround" })).toEqual({
    cancelled: true,
  });
  await chat.settled();
  expect(last(own().at(-1) as Asked)).toStartWith(
    'user <task-result id="LookAround" status="cancelled">\nThe user stopped it.',
  );
  expect(await listed(chat.file)).toEqual(["LookAround aborted"]);
  expect(await chat.ask("cancel_subagent", { subagentId: "LookAround" })).toEqual({
    cancelled: false,
  });
  await expect(
    chat.ask("steer_subagent", { subagentId: "LookAround", message: "more" }),
  ).rejects.toThrow("LookAround does not work any more.");

  // One the chat stops itself: it knows, and hears no more of it.
  await tell("look right");
  await began("right");
  await calls("subagent_stop", { id: "LookAround" });
  expect(last(own().at(-1) as Asked)).toBe("tool LookAround is stopped.");
  const { length } = at.model.asked;
  await Bun.sleep(QUIET_MS);
  expect(at.model.asked).toHaveLength(length);
  expect(await chat.ask("get_state", {})).toMatchObject({ isSettled: true });
  await calls("subagent_stop", { id: "LookAround" });
  expect(last(own().at(-1) as Asked)).toBe("tool LookAround does not work any more.");
  await calls("subagent_tell", { id: "Nobody", message: "hey" });
  expect(last(own().at(-1) as Asked)).toBe(
    'tool No subagent is called "Nobody". There are: LookAround.',
  );
});

test("one that is woken goes on counting from what it had come to", async () => {
  const { chat, show, calls } = await chatOf();
  await chat.ask("set_subagent_subscription", { level: "progress" });
  await Promise.all([show("around"), show("left")]);
  await calls("task", tasks("look around"));
  await chat.settled();
  const before = told(chat.events).progress.at(-1);
  expect(before).toMatchObject({ toolCount: 1 });
  chat.events.length = 0;
  await chat.ask("wake_subagent", { subagentId: "LookAround", message: "look left" });
  await chat.settled();
  const { progress } = told(chat.events);
  const [first, last] = [progress[0], progress.at(-1)];
  expect(first).toMatchObject({ toolCount: 1, tokens: before?.tokens, cost: before?.cost });
  expect(first?.durationMs).toBeGreaterThanOrEqual(before?.durationMs ?? Number.NaN);
  expect(last?.toolCount).toBe(2);
  expect(last?.tokens).toBeGreaterThan(before?.tokens ?? Number.NaN);
  expect(last?.cost).toBeGreaterThan(before?.cost ?? Number.NaN);
});

test("a helper is woken under the chat's next program, with all it knew: what its model is asked begins with the same words", async () => {
  const { at, chat, show, calls, of } = await chatOf();
  await show("around");
  await calls("task", tasks("look around"));
  await chat.settled();
  await chat.ask("wake_subagent", { subagentId: "LookAround", message: "and then" });
  await chat.settled();
  await chat.end();
  const next = await at.start({}, chat.file);
  expect(await next.ask("get_state", {})).toMatchObject({ isSettled: true });
  await next.ask("wake_subagent", { subagentId: "LookAround", message: "once more" });
  await next.settled();
  const [, , before, after] = of().map(({ body }) => body);
  expect(after?.messages.slice(0, before?.messages.length)).toEqual(before?.messages as never);
  expect(after?.tools).toEqual(before?.tools as never);
  expect(after?.prompt_cache_key).toBe(before?.prompt_cache_key as string);
  expect(of()[3]?.lines.slice(-2)).toEqual([
    "assistant all is well, after user and then",
    "user once more",
  ]);
  expect(told(next.events).helpers).toEqual(["LookAround", "LookAround completed"]);
});

test("helpers cut off with the chat's program: the next one says so once, begins nothing by that, and can wake them", async () => {
  const { at, chat, began, show, calls } = await chatOf();
  await show("before");
  await calls("task", tasks("look before", "look around"));
  await began("around");
  await until(async () => (await chat.ask("get_subagents", {})).subagents.length === 1);
  await Bun.sleep(QUIET_MS);
  chat.child.kill("SIGKILL");
  await chat.child.exited;
  await rm(join(at.folder, "around-began"));
  const { length } = at.model.asked;
  const notices = async () =>
    (await entriesOf(chat.file)).flatMap(({ type, content }) =>
      type === "custom_message" ? [content] : [],
    );
  const next = await at.start({}, chat.file);
  await until(async () => (await notices()).length === 2);
  expect((await notices())[1]).toStartWith(
    '<task-result id="LookAround" status="cancelled">\nThe chat\'s program ended while it worked.',
  );
  await Bun.sleep(QUIET_MS);
  expect(at.model.asked).toHaveLength(length);
  expect((await listed(chat.file)).sort()).toEqual(["LookAround aborted", "LookBefore completed"]);
  await next.say("hello");
  expect(at.model.asked.at(-1)?.lines.slice(-2)).toEqual([
    `user ${(await notices())[1]}`,
    "user hello",
  ]);
  // Its program ended as its server had it end, with one at work again: the same.
  await next.ask("wake_subagent", { subagentId: "LookAround", message: "look around" });
  await began("around");
  await next.end();
  const third = await at.start({}, chat.file);
  await until(async () => (await notices()).length === 3);
  await third.end();
  const fourth = await at.start({}, chat.file);
  await show("around");
  await fourth.ask("wake_subagent", { subagentId: "LookAround", message: "go on" });
  await fourth.settled();
  expect(await notices()).toHaveLength(4);
  expect((await notices())[3]).toContain("all is well, after user go on");
});

test("the pause holds helpers too: no tool begins and nothing is asked until the chat goes on, nor after a stop", async () => {
  const { at, chat, began, show, calls } = await chatOf((asked) => {
    const reply = looking(asked);
    return last(asked).startsWith("user look slowly")
      ? { ...reply, text: "one two three four five", each: 60 }
      : reply;
  });
  await calls("task", tasks("look around", "look slowly"));
  await began("around");
  await chat.ask("pause", {});
  await show("around");
  await Bun.sleep(300 + QUIET_MS);
  expect(at.model.asked).toHaveLength(4);
  expect(existsSync(join(at.folder, "slowly-began"))).toBeFalse();
  expect(await chat.ask("cancel_subagent", { subagentId: "LookSlowly" })).toEqual({
    cancelled: true,
  });
  await Bun.sleep(QUIET_MS);
  // Its end is told once the chat goes on.
  expect(at.model.asked).toHaveLength(4);
  await chat.ask("resume", {});
  await chat.settled();
  expect(existsSync(join(at.folder, "slowly-began"))).toBeFalse();
  const heard = at.model.asked.slice(4).map(last).join("\n");
  expect(heard).toContain('id="LookSlowly" status="cancelled"');
  expect(heard).toContain('id="LookAround" status="completed"');
});

test("six work at once and the others wait; one that waits is stopped before it asks for anything", async () => {
  const { chat, show, calls, of } = await chatOf();
  const all = Array.from({ length: 8 }, (_, nth) => `look place${nth}`);
  await calls("task", tasks(...all));
  await until(() => of().length === 6);
  await Bun.sleep(QUIET_MS);
  expect(of()).toHaveLength(6);
  const states = async () =>
    (await chat.ask("get_subagents", {})).subagents.map(({ status }) => status).join(" ");
  expect(await states()).toBe(`${"running ".repeat(6)}pending pending`);
  expect(await chat.ask("cancel_subagent", { subagentId: "LookPlace6" })).toEqual({
    cancelled: true,
  });
  await show("place0");
  await until(() => of().some((asked) => last(asked) === "user look place7"));
  expect(await states()).toBe("running running running running running running");
  expect(of().some(({ lines }) => lines[1] === "user look place6")).toBeFalse();
  await Promise.all(all.map((task) => show(task.slice("look ".length))));
  await chat.settled();
});

test("a helper has the tools for files, commands and the browser, none of the app's, and starts none of its own; its model, folder and name are as the chat says", async () => {
  const { at, chat, beside, show, calls, own, of } = await chatOf();
  await mkdir(join(at.folder, "inner"));
  await Bun.write(join(at.folder, "inner", "around"), "");
  await calls("task", {
    tasks: [
      { task: "look around", name: "the best one", cwd: "inner", model: "fake/other" },
      { task: "look around", name: "The Best One", cwd: "inner" },
    ],
  });
  await chat.settled();
  expect(new Set(of().map(({ body }) => body.model))).toEqual(new Set(["other", "m"]));
  expect(existsSync(join(at.folder, "inner", "around-began"))).toBeTrue();
  expect((await listed(chat.file)).sort()).toEqual([
    "TheBestOne completed",
    "TheBestOne2 completed",
  ]);
  const chats = namesOf(own()[0] as Asked);
  expect(chats).toEqual(expect.arrayContaining(["task", "subagent_tell", "subagent_stop"]));
  const files = ["read", "bash", "edit", "write", "ls", "grep", "find"];
  expect(namesOf(of()[0] as Asked).sort()).toEqual(
    [
      ...files.filter((name) => chats.includes(name)),
      ...browserTools({} as never).map(({ name }) => name),
    ].sort(),
  );
  // Woken, it is where it was, with its own model.
  await rm(join(at.folder, "inner", "around-began"));
  await chat.ask("wake_subagent", { subagentId: "TheBestOne", message: "look around" });
  await chat.settled();
  expect(of().at(-1)?.body.model).toBe("other");
  expect(existsSync(join(at.folder, "inner", "around-began"))).toBeTrue();

  // Where something is wrong with one, none begins.
  await show("around");
  const before = (await readdir(beside)).sort();
  for (const [wrong, why] of [
    [{ model: "fake/none" }, 'There is no model "fake/none". There are: fake/'],
    [{ cwd: "nowhere" }, `There is no folder ${join(at.folder, "nowhere")}.`],
    [{ agent: "scout" }, "Validation failed"],
  ] as const) {
    await calls("task", { tasks: [{ task: "look around" }, { task: "look around", ...wrong }] });
    expect(last(own().at(-1) as Asked)).toContain(why);
  }
  expect((await readdir(beside)).sort()).toEqual(before);
});

test("a helper is told what the person wrote as its chat is, each thing once, and reads a skill; woken later, it has what changed", async () => {
  const own = (at: Place, path: string) => join(at.root, "person", path);
  const givenAt = (at: Place): Given => ({ env: { [PERSONS_FOLDER_VARIABLE]: own(at, "") } });
  const {
    at,
    chat,
    calls,
    own: chats,
    of,
  } = await chatOf(
    (asked) =>
      last(asked) === "user look skilfully"
        ? call("read", { path: "skill://garden" })
        : looking(asked),
    async (at) => {
      await Bun.write(own(at, "AGENTS.md"), "Answer plainly.");
      await Bun.write(own(at, "RULES.md"), "Never shout.");
      const skill = "---\ndescription: How the garden is kept\n---\nBeans first.\n";
      await Bun.write(own(at, "skills/garden/SKILL.md"), skill);
      await Bun.write(join(at.folder, "AGENTS.md"), "This is the garden's folder.");
      await Bun.write(join(at.folder, ".git/HEAD"), "ref: refs/heads/main\n");
      return givenAt(at);
    },
  );
  await calls("task", tasks("look skilfully"));
  await chat.settled();
  const [first, second] = of() as [Asked, Asked];
  const written = ["Answer plainly.", "garden's folder.", "Never shout.", "How the garden is kept"];
  for (const asked of [first, chats()[0] as Asked])
    expect(written.map((words) => wordsOf(asked).split(words).length - 1)).toEqual([1, 1, 1, 1]);
  expect(last(second)).toContain("Beans first.");
  // What the app tells a chat of threads, links and the like is the chat's alone.
  expect(wordsOf(chats()[0] as Asked)).toContain("<addendum>");
  expect(wordsOf(first)).not.toContain("<addendum>");

  await chat.end();
  await Bun.write(own(at, "AGENTS.md"), "Answer at length.");
  const next = await at.start(givenAt(at), chat.file);
  await next.ask("wake_subagent", { subagentId: "LookSkilfully", message: "and now" });
  await next.settled();
  const woken = of().at(-1) as Asked;
  expect(wordsOf(woken)).not.toContain("Answer plainly.");
  expect(wordsOf(woken).split("Answer at length.")).toHaveLength(2);
  expect(wordsOf(woken).split("Never shout.")).toHaveLength(2);
});

test("a helper in another folder is told what is written for that one, not for its chat's, also woken once it is gone", async () => {
  const { at, chat, calls, of } = await chatOf(
    (asked) =>
      last(asked) === "user look skilfully"
        ? call("read", { path: "skill://boat" })
        : looking(asked),
    async (at) => {
      const skill = (about: string) => `---\ndescription: ${about}\n---\nCaulk it first.\n`;
      const own = join(at.root, "person");
      for (const [path, text] of Object.entries({
        "person/AGENTS.md": "Answer plainly.",
        "work/.git/HEAD": "ref: refs/heads/main\n",
        "work/AGENTS.md": "This is the garden's folder.",
        "work/.omp/skills/garden/SKILL.md": skill("How the garden is kept"),
        "harbour/.git/HEAD": "ref: refs/heads/main\n",
        "harbour/AGENTS.md": "This is the harbour.",
        "harbour/.omp/skills/boat/SKILL.md": skill("How a boat is kept"),
        "harbour/pier/AGENTS.md": "This is the pier.",
      }))
        await Bun.write(join(at.root, path), text);
      await symlink(join(at.root, "harbour/pier"), join(at.folder, "pier"));
      return { env: { [PERSONS_FOLDER_VARIABLE]: own } };
    },
  );
  await calls("task", { tasks: [{ task: "look skilfully", cwd: "pier" }] });
  await chat.settled();
  const heard = (asked: Asked) => {
    const words = ["plainly.", "garden", "the harbour.", "the pier.", "How a boat is kept"];
    return words.filter((each) => wordsOf(asked).includes(each));
  };
  const theirs = ["plainly.", "the harbour.", "the pier.", "How a boat is kept"];
  const [first, second] = of() as [Asked, Asked];
  expect(heard(first)).toEqual(theirs);
  expect(last(second)).toContain("Caulk it first.");
  await chat.ask("wake_subagent", { subagentId: "LookSkilfully", message: "and now" });
  await chat.settled();
  expect(heard(of().at(-1) as Asked)).toEqual(theirs);
  await rm(join(at.root, "harbour"), { recursive: true });
  await chat.ask("wake_subagent", { subagentId: "LookSkilfully", message: "and then" });
  await chat.settled();
  expect(last(of().at(-1) as Asked)).toBe("user and then");
  expect(heard(of().at(-1) as Asked)).not.toContain("the harbour.");
});

test("a helper finds and calls the tools of the person's MCP servers, over the chat's line to them; its stop ends a call there", async () => {
  const garden = server("garden", "ready", "Looks after a garden.");
  const water = tool("garden", "water", "Waters the plants");
  const mcp = new MadeServers(
    { servers: [garden, server("post", "signed_out")], tools: [water] },
    (word) =>
      word === "forever"
        ? new Promise(() => undefined)
        : { content: [{ type: "text", text: `watered ${word}` }] },
  );
  const { at, chat, calls, of, own } = await chatOf(
    (asked) => {
      const said = last(asked);
      const [, does, word] = /^user look (water|fell) (\w+)/.exec(said) ?? [];
      if (does !== undefined) {
        const its = `mcp__${does === "water" ? "garden" : "wood"}_${does}`;
        return namesOf(asked).includes(its)
          ? call(its, { word })
          : call("tool_search", { query: does });
      }
      return said.startsWith("tool Loaded")
        ? call(namesOf(asked).findLast((name) => name.startsWith("mcp__")) ?? "", { word: "beans" })
        : looking(asked);
    },
    { mcp },
  );
  await calls("task", tasks("look water beans", "look water beans"));
  await chat.settled();
  expect(wordsOf(of()[0] as Asked)).toContain("- garden: Looks after a garden.");
  expect(mcp.calls.map(({ tool }) => tool)).toEqual([water.name, water.name]);
  expect(last(own().at(-1) as Asked)).toContain("after tool watered beans");
  // Said by the chat; its helpers do not say it once more.
  const notices = chat.events.flatMap((event) => (event.type === "notice" ? [event.message] : []));
  expect(notices).toEqual([expect.stringContaining("post wants you to sign in")]);

  // Woken, it is told what came and went meanwhile, also under the next program.
  await chat.end();
  const wood = tool("wood", "fell", "Fells a tree");
  mcp.set({ servers: [garden, server("wood")], tools: [water, wood] });
  const next = await at.start({ mcp }, chat.file);
  const before = of().at(-1) as Asked;
  await next.ask("wake_subagent", { subagentId: "LookWaterBeans", message: "look fell it" });
  await next.settled();
  expect(mcp.calls.at(-1)?.tool).toBe(wood.name);
  const woken = of().at(-1) as Asked;
  expect(namesOf(woken)).toEqual(expect.arrayContaining([water.name, wood.name]));
  expect(wordsOf(woken)).toContain("- wood");
  expect(woken.lines.slice(0, before.lines.length - 1)).toEqual(before.lines.slice(0, -1));

  await next.ask("wake_subagent", { subagentId: "LookWaterBeans", message: "look water forever" });
  await until(() => mcp.calls.at(-1)?.arguments && mcp.calls.length === 4);
  await next.ask("cancel_subagent", { subagentId: "LookWaterBeans" });
  expect(mcp.stopped).toEqual([mcp.calls[3]?.id as string]);
});

test("a helper reads a page of the web, and reads on in it once it is woken", async () => {
  const { at, chat, calls, of } = await chatOf(
    (asked) => {
      const said = last(asked);
      if (said === "user look web") return call("fetch_content", { url: `${at.model.url}/page` });
      const [, responseId] = /user on in (\S+)/.exec(said) ?? [];
      if (responseId !== undefined) return call("get_search_content", { responseId, urlIndex: 0 });
      return looking(asked);
    },
    { plugins: ["web", "background", "todo"] },
  );
  await calls("task", tasks("look web"));
  await chat.settled();
  const [first, second] = of() as [Asked, Asked];
  const more = ["web_search", "fetch_content", "get_search_content", "bg_run", "todo", "keep"];
  expect(more.filter((name) => namesOf(first).includes(name))).toEqual(more.slice(0, 3));
  expect(last(second)).toContain("loses them all again");
  const results = (await entriesOf(chat.file.replace(/\.jsonl$/, "/LookWeb.jsonl"))).find(
    ({ customType }) => customType === "web-search-results",
  );
  const message = `on in ${results.data.id}`;
  await chat.ask("wake_subagent", { subagentId: "LookWeb", message });
  await chat.settled();
  expect(last(of().at(-1) as Asked)).toContain("loses them all again");
});

test("a helper that fails says why, and can be asked again", async () => {
  const { chat, show, calls, own, of } = await chatOf((asked) =>
    last(asked) === "user look sadly" ? { status: 400, text: "no such thing" } : looking(asked),
  );
  await calls("task", tasks("look sadly"));
  await chat.settled();
  expect(last(own().at(-1) as Asked)).toMatch(/status="failed">\nIt failed: .*no such thing/);
  expect(await listed(chat.file)).toEqual(["LookSadly failed"]);
  await show("around");
  await chat.ask("wake_subagent", { subagentId: "LookSadly", message: "look around" });
  await chat.settled();
  expect(last(own().at(-1) as Asked)).toContain('id="LookSadly" status="completed"');
  expect(
    of()
      .at(-1)
      ?.lines.some((line) => line.includes("no such thing")),
  ).toBeFalse();
});

test("a helper that is over its limit is summed up, and woken with the summary, under the next program too", async () => {
  const at = await place((asked) => {
    if (isSummary(asked.lines)) return { text: "in short" };
    if (last(asked).startsWith("user <task-result") || !last(asked).startsWith("user look"))
      return looking(asked);
    return { ...looking(asked), tokens: 95_000 };
  });
  const given = { settings: { compaction: { keepRecentTokens: 1 } } };
  await Bun.write(join(at.folder, "around"), "");
  const chat = await at.start(given);
  await chat.say(`task ${JSON.stringify(tasks("look around"))}`);
  const summed = () => at.model.asked.filter(({ lines }) => isSummary(lines)).length;
  expect(summed()).toBe(1);
  await chat.end();
  const next = await at.start(given, chat.file);
  await next.ask("wake_subagent", { subagentId: "LookAround", message: "and then" });
  await next.settled();
  const woken = at.model.asked.find((asked) => last(asked) === "user and then");
  expect(woken?.lines.join("\n")).toContain("in short");
  expect(woken?.lines.join("\n")).not.toContain("user look around");
  expect(summed()).toBe(1);
});

test("a chat is not handed over while a helper works, nor before what it found was answered", async () => {
  const { chat, began, show, calls, own } = await chatOf();
  await calls("task", tasks("look around"));
  await began("around");
  await chat.ask("hand_back", {});
  await Bun.sleep(QUIET_MS);
  expect(chat.child.exitCode).toBeNull();
  await show("around");
  expect(await chat.child.exited).toBe(0);
  expect(last(own().at(-1) as Asked)).toContain('id="LookAround" status="completed"');
  expect((await entriesOf(chat.file)).at(-1).message.content).toMatchObject([{ text: "ok" }]);
});

test("a chat that begins anew leaves its helpers, and hears nothing of them", async () => {
  const { at, chat, began, show, calls, own } = await chatOf();
  await calls("task", tasks("look around"));
  await began("around");
  await chat.ask("new_session", {});
  await until(async () => (await chat.ask("get_state", {})).isSettled);
  expect(await chat.ask("get_subagents", {})).toEqual({ subagents: [] });
  await show("around");
  const { length } = at.model.asked;
  await Bun.sleep(QUIET_MS);
  expect(at.model.asked).toHaveLength(length);
  await chat.say("hello");
  expect(own().at(-1)?.lines).toEqual(["system", "user hello"]);
});

test("a chat at rest after its helpers sends nothing, goes on with the same words, and left files in its own folders alone", async () => {
  // Its clock goes so fast that whatever comes after minutes of rest comes now.
  const { at, chat, show, calls } = await chatOf(looking, { faster: 300 });
  const before = (await readdir(tmpdir())).sort();
  await show("around");
  await calls("task", tasks("look around"));
  await chat.settled();
  expect(chat.events.filter(({ type }) => type === "notice")).toEqual([]);
  const { length } = at.model.asked;
  await Bun.sleep(3_000);
  expect(at.model.asked).toHaveLength(length);
  expect((await readdir(at.folder)).sort()).toEqual(["around", "around-began", "notes.txt"]);
  expect((await readdir(tmpdir())).sort()).toEqual(before);
  await asksTheSame(at, chat, {}, "more");
});

test("a helper's command gets a saved secret's value, which is told nowhere; no other tool of its does", async () => {
  const value = "made-up-value-0001";
  const placeholder = "$$ONE_ABCDEFGH1234$$";
  const steps: Reply[] = [
    call("bash", { command: `cat it.txt; printf %s '${placeholder}' | wc -c` }),
    call("write", { path: "other.txt", content: placeholder }),
    { text: `It is ${placeholder}.` },
  ];
  const at = await place((asked) => (ofHelper(asked) ? (steps.shift() as Reply) : looking(asked)));
  await Bun.write(join(at.folder, "it.txt"), `it is ${value}\n`);
  const chat = await at.start({ secrets: [{ placeholder, value, name: "ONE" }] });
  await chat.ask("set_subagent_subscription", { level: "progress" });
  await chat.say(`task ${JSON.stringify(tasks("look at it"))}`);
  const [, after, refused] = at.model.asked.filter(ofHelper).map(last);
  expect(after).toBe(`tool it is ${placeholder}\n${value.length}\n`);
  expect(refused).toStartWith("tool Saved secrets are filled in only for commands (bash)");
  expect(existsSync(join(at.folder, "other.txt"))).toBe(false);
  const transcript = await Bun.file(
    join(chat.file.replace(/\.jsonl$/, ""), "LookAtIt.jsonl"),
  ).text();
  expect(transcript).toContain(`It is ${placeholder}.`);
  for (const each of [transcript, await Bun.file(chat.file).text(), JSON.stringify(chat.events)])
    expect(each).not.toContain(value);
  expect(JSON.stringify(at.model.asked.map(({ body }) => body))).not.toContain(value);
});
