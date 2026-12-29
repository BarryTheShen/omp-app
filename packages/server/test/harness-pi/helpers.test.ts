/**
 * A pi chat's helpers: they work beside the chat, tell it by themselves what they found, are written to, stopped and woken,
 * by the chat and from the app, and stand in the app as a chat's helpers do.
 */
import { afterEach, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { Spending } from "../../src/harness/spending";
import { SubagentScanCache } from "../../src/modules/A1/sessions/subagent-cache";
import { collectSubagentTranscripts } from "../../src/modules/A1/sessions/subagents";
import { type Asked, isSummary, type Reply } from "./model";
import { asksTheSame, endAll, entriesOf, type Given, place, test, until } from "./rig";

afterEach(endAll);

/** Long enough for whatever would come. */
const QUIET_MS = 700;
const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const last = ({ lines }: Asked): string => lines.at(-1) ?? "";
const tasks = (...all: string[]) => ({ tasks: all.map((task) => ({ task })) });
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

async function chatOf(answer: (asked: Asked) => Reply = looking, given: Given = {}) {
  const at = await place(answer);
  const chat = await at.start(given);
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
      agent: "helper",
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
  const tell = (message: string) => calls("helper_tell", { id: "LookAround", message });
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
    'user <task-result id="LookAround" status="aborted">\nThe user stopped it.',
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
  await calls("helper_stop", { id: "LookAround" });
  expect(last(own().at(-1) as Asked)).toBe("tool LookAround is stopped.");
  const { length } = at.model.asked;
  await Bun.sleep(QUIET_MS);
  expect(at.model.asked).toHaveLength(length);
  expect(await chat.ask("get_state", {})).toMatchObject({ isSettled: true });
  await calls("helper_stop", { id: "LookAround" });
  expect(last(own().at(-1) as Asked)).toBe("tool LookAround does not work any more.");
  await calls("helper_tell", { id: "Nobody", message: "hey" });
  expect(last(own().at(-1) as Asked)).toBe(
    'tool No helper is called "Nobody". There are: LookAround.',
  );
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
  const { at, chat, beside, began, show, calls } = await chatOf();
  await show("before");
  await calls("task", tasks("look before", "look around"));
  await began("around");
  await until(async () => (await chat.ask("get_subagents", {})).subagents.length === 1);
  await Bun.sleep(QUIET_MS);
  chat.child.kill("SIGKILL");
  await chat.child.exited;
  // One of the plugin's that ran helpers before, which says nothing of the chat having been told.
  const old = (await Bun.file(join(beside, "LookBefore.jsonl")).text()).trimEnd().split("\n");
  await Bun.write(join(beside, "Helper-1.jsonl"), `${old.slice(0, -2).join("\n")}\n`);
  await rm(join(at.folder, "around-began"));
  const { length } = at.model.asked;
  const notices = async () =>
    (await entriesOf(chat.file)).flatMap(({ type, content }) =>
      type === "custom_message" ? [content] : [],
    );
  const next = await at.start({}, chat.file);
  await until(async () => (await notices()).length === 2);
  expect((await notices())[1]).toStartWith(
    '<task-result id="LookAround" status="aborted">\nThe chat\'s program ended while it worked.',
  );
  await Bun.sleep(QUIET_MS);
  expect(at.model.asked).toHaveLength(length);
  expect((await listed(chat.file)).sort()).toEqual([
    "Helper-1 stopped",
    "LookAround aborted",
    "LookBefore completed",
  ]);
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
  // One of the old form goes on too.
  await fourth.ask("wake_subagent", { subagentId: "Helper-1", message: "and you" });
  await fourth.settled();
  expect((await notices())[4]).toContain("all is well, after user and you");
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
  expect(heard).toContain('id="LookSlowly" status="aborted"');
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

test("a helper has the tools for files and commands and starts none of its own; its model, folder and name are as the chat says", async () => {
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
  const names = ({ body: { tools = [] } }: Asked) => tools.map((tool) => tool.function.name);
  expect(names(own()[0] as Asked)).toEqual(
    expect.arrayContaining(["task", "helper_tell", "helper_stop"]),
  );
  expect(names(of()[0] as Asked).sort()).toEqual(
    ["read", "bash", "edit", "write", "ls", "grep", "find"]
      .filter((name) => names(own()[0] as Asked).includes(name))
      .sort(),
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
