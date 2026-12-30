import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withAttached } from "@omp-app/contracts";
import type { AssistantMessage, ChatMessage } from "@omp-app/contracts/chat";
import type { ChatEvent, ChatHostState } from "@omp-app/contracts/chat-host";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { held, servedProgram } from "../test-fixtures/served-program";
import { ChatFile } from "./chat-file";
import { withFilePaths } from "./sent-files";
import { type Run, Turns, type TurnsOptions } from "./turns";

let folder = "";
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "omp-turns-"));
});
afterAll(() => removeTree(folder));

const PICTURE = { type: "image" as const, data: "aGk=", mimeType: "image/png" };

const reply = (text: string, more: Partial<AssistantMessage> = {}): AssistantMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
  stopReason: "stop",
  timestamp: 0,
  ...more,
});

/** Tells a reply from its first word to its last. */
const say = (run: Run, message: AssistantMessage): void => {
  run.emit({ type: "message_start", message });
  run.emit({ type: "message_end", message });
};

/** A chat whose harness does `answer`, and `command` for what a person runs in it. */
function chat(
  answer: (run: Run) => Promise<void>,
  command?: () => Promise<void>,
  more: Pick<TurnsOptions, "background" | "answered" | "works" | "wentBack"> = {},
) {
  const begin = (): ChatFile =>
    ChatFile.begin(join(folder, "sessions"), "/work", (error) => {
      throw error;
    });
  let turns: Turns | undefined;
  const program = servedProgram(
    (frame) => {
      turns = new Turns({
        frame,
        file: begin(),
        another: begin,
        answer,
        state: () => ({ model: { provider: "p", id: "m", name: "M" } }),
        ...more,
      });
      const bash = async () => {
        await command?.();
        return { output: "", exitCode: 0, cancelled: false, truncated: false };
      };
      return { ...turns.methods, bash };
    },
    ["live_events", "bash"],
    () => (turns as Turns).close(),
  );
  const state = async (): Promise<ChatHostState> => {
    const id = crypto.randomUUID();
    await program.ask(id, "get_state");
    return program.answerTo(id)?.result as ChatHostState;
  };
  /** What the events say, in a word or two each. */
  const told = (): string[] => program.events().flatMap(inWords);
  /** Waits until nothing was told for 30 ms. */
  const quiet = async (): Promise<void> => {
    for (let told = -1; told !== program.events().length; await Bun.sleep(30))
      told = program.events().length;
  };
  return { ...program, state, told, quiet, turns: turns as unknown as Turns };
}

const textOf = (message: ChatMessage): string =>
  "content" in message && Array.isArray(message.content)
    ? message.content.map((part) => (part.type === "text" ? part.text : `[${part.type}]`)).join(" ")
    : "";

function inWords(event: ChatEvent): string[] {
  switch (event.type) {
    case "message_end": {
      const { message } = event;
      const why = message.role === "assistant" ? message.stopReason : "";
      return [[message.role, textOf(message), why === "stop" ? "" : why].filter(Boolean).join(" ")];
    }
    case "agent_start":
      return ["begins"];
    case "agent_end":
      return [event.isTerminal ? "ends" : "ends for now"];
    case "prompt_result":
      return [`${event.requestId} ${event.status}${event.sessionSettled ? " settled" : ""}`];
    case "queue_update":
      return [`waits: ${[...event.steering, ...event.followUp].join(", ")}`];
    case "session_settled":
      return ["settled"];
    case "pause_changed":
      return [event.pausedAt === null ? "goes on" : "paused"];
    default:
      return [];
  }
}

test("a message begins a run: it shows, then the reply, the end, the prompt's result, and that nothing is left", async () => {
  const at = chat(async (run) => {
    await run.step();
    say(run, reply(`you said ${run.messages[0]?.text}`));
  });
  await at.ask("1", "prompt", { text: "hello", images: [PICTURE] });
  await at.quiet();
  expect(at.told()).toEqual([
    "begins",
    "user hello [image]",
    "assistant you said hello",
    "ends",
    "1 completed settled",
    "settled",
  ]);
  expect(at.answerTo("1")).toMatchObject({ ok: true, result: { resultFollows: true } });
  expect(at.turns.file.messages.map(textOf)).toEqual(["hello [image]", "you said hello"]);
  expect(await at.state()).toMatchObject({ isStreaming: false, isSettled: true, messageCount: 2 });
  // Nothing was said: nothing follows.
  await at.ask("2", "prompt", { text: "  " });
  expect(at.answerTo("2")).toMatchObject({ result: { resultFollows: false } });
});

test("a message is answered before the turn that it begins is told, and so is another try", async () => {
  let isDown = true;
  const at = chat(async (run) => {
    await run.step();
    if (isDown) throw new Error("cut off");
    say(run, reply("hello"));
  });
  await at.ask("1", "prompt", { text: "hello" });
  await at.quiet();
  isDown = false;
  await at.ask("2", "prompt", { text: "/retry" });
  await at.quiet();
  const told = at.written.map(({ kind, id, event }) =>
    kind === "response" ? `answer ${id}` : (event as ChatEvent | undefined)?.type,
  );
  expect(told.filter((each) => each === "agent_start" || each?.startsWith("answer"))).toEqual([
    "answer 1",
    "agent_start",
    "answer 2",
    "agent_start",
  ]);
});

test("a file sent along is named to the harness by its path, also as it is tried again; the chat keeps the message as sent", async () => {
  const got: string[] = [];
  const at = chat(async (run) => {
    for (const { text } of [...run.messages, ...(await run.step())]) got.push(text);
    if (!run.again) throw new Error("cut off");
    say(run, reply("read"));
  });
  const text = withAttached("look", [{ name: "list.txt", size: "4 B" }]);
  await at.ask("1", "prompt", { text });
  await at.quiet();
  await at.ask("2", "prompt", { text: "/retry" });
  await at.quiet();
  const { path } = at.turns.file;
  const given = withFilePaths(text, path);
  expect(given).toContain(join(path.replace(/\.jsonl$/, ""), "local", "list.txt"));
  expect(got).toEqual([given, given]);
  expect(at.turns.file.messages.map(textOf)).toEqual([text, "", "read"]);
});

test("what comes while a run goes on waits for its next step or for its end, and stands in the chat's state", async () => {
  const first = held();
  const at = chat(async (run) => {
    const asked = [...run.messages, ...(await run.step())];
    if (asked[0]?.text === "one") await first.wait;
    asked.push(...(await run.step()));
    say(run, reply(asked.map(({ text }) => text).join("+")));
  });
  await at.ask("1", "prompt", { text: "one" });
  await at.ask("2", "prompt", { text: "later", streamingBehavior: "followUp" });
  await at.ask("3", "prompt", { text: "now", images: [PICTURE], streamingBehavior: "steer" });
  await at.ask("4", "prompt", { text: "how?" });
  expect(at.answerTo("4")).toMatchObject({ ok: false, error: { code: "agent_busy" } });
  expect(await at.state()).toMatchObject({
    isStreaming: true,
    isSettled: false,
    queuedMessageCount: 2,
    queuedMessages: {
      steering: ["now"],
      followUp: ["later"],
      images: { steering: [[PICTURE]], followUp: [[]] },
    },
  });
  first.finish();
  await at.quiet();
  expect(at.told()).toEqual([
    "begins",
    "user one",
    "waits: later",
    "waits: now, later",
    "waits: later",
    "user now [image]",
    "assistant one+now",
    "ends for now",
    "1 completed",
    "3 completed",
    "waits: ",
    "begins",
    "user later",
    "assistant later",
    "ends",
    "2 completed settled",
    "settled",
  ]);
});

test("a stop ends the reply where it stood, and the first that waits begins the next run", async () => {
  const at = chat(async (run) => {
    if (run.messages[0]?.text !== "one") return say(run, reply("yes"));
    run.emit({ type: "message_start", message: reply("half a") });
    await new Promise((_, reject) =>
      run.signal.addEventListener("abort", () => reject(run.signal.reason)),
    );
  });
  await at.ask("1", "prompt", { text: "one" });
  await at.ask("2", "prompt", { text: "two", streamingBehavior: "followUp" });
  await at.ask("3", "abort");
  await at.quiet();
  expect(at.answerTo("3")).toMatchObject({ ok: true });
  expect(at.told()).toEqual([
    "begins",
    "user one",
    "waits: two",
    "assistant half a aborted",
    "ends for now",
    "1 aborted",
    "waits: ",
    "begins",
    "user two",
    "assistant yes",
    "ends",
    "2 completed settled",
    "settled",
  ]);
});

test("what comes as a tool is about to run waits until every tool of the reply has its result", async () => {
  const called = held();
  const asked: string[][] = [];
  const result = (toolCallId: string): ChatMessage => ({
    role: "toolResult",
    toolCallId,
    toolName: "read",
    content: [{ type: "text", text: `of ${toolCallId}` }],
    isError: false,
    timestamp: 0,
  });
  const at = chat(async (run) => {
    const next = async (): Promise<void> => {
      asked.push((await run.step()).map(({ text }) => text));
    };
    await next();
    const calls = ["a", "b"].map((id) => ({
      type: "toolCall" as const,
      id,
      name: "read",
      arguments: {},
    }));
    say(run, reply("", { content: calls, stopReason: "toolUse" }));
    await called.wait;
    for (const { id } of calls) {
      await next();
      const message = result(id);
      run.emit({ type: "message_start", message });
      run.emit({ type: "message_end", message });
    }
    await next();
    say(run, reply("done"));
  });
  await at.ask("1", "prompt", { text: "look" });
  await at.ask("2", "prompt", { text: "faster", streamingBehavior: "steer" });
  called.finish();
  await at.quiet();
  expect(asked).toEqual([[], [], [], ["faster"]]);
  expect(at.turns.file.messages.map(textOf)).toEqual([
    "look",
    "[toolCall] [toolCall]",
    "of a",
    "of b",
    "faster",
    "done",
  ]);
});

test("a stop that takes back what waits hands it over, and one message can be taken back", async () => {
  const at = chat(async (run) => {
    await new Promise<void>((resolve) => run.signal.addEventListener("abort", () => resolve()));
  });
  await at.ask("1", "prompt", { text: "one" });
  await at.ask("2", "prompt", { text: "two", images: [PICTURE], streamingBehavior: "followUp" });
  await at.ask("3", "prompt", { text: "three", streamingBehavior: "steer" });
  await at.ask("4", "prompt", { text: "four", streamingBehavior: "steer" });
  await at.ask("5", "remove_queued_message", { message: "four", queue: "followUp" });
  await at.ask("6", "remove_queued_message", { message: "four", queue: "steering" });
  expect(["5", "6"].map((id) => at.answerTo(id)?.result)).toEqual([
    { removed: false },
    { removed: true, text: "four" },
  ]);
  await at.quiet();
  expect(at.told().slice(-2)).toEqual(["waits: three, two", "4 aborted"]);
  await at.ask("7", "abort_and_restore_queue");
  await at.quiet();
  expect(at.answerTo("7")?.result).toEqual({
    steering: [{ text: "three" }],
    followUp: [{ text: "two", images: [PICTURE] }],
  });
  // Where no reply had begun, one says that it was stopped.
  expect(at.told().slice(-7)).toEqual([
    "waits: ",
    "assistant aborted",
    "ends",
    "2 aborted settled",
    "3 aborted settled",
    "1 aborted settled",
    "settled",
  ]);
});

test("a pause holds a run before its next step, and what comes to a chat at rest until it goes on", async () => {
  const at = chat(async (run) => {
    const asked = [...run.messages, ...(await run.step())];
    say(run, reply(asked.map(({ text }) => text).join("+")));
  });
  await at.ask("1", "pause");
  await at.ask("2", "prompt", { text: "one" });
  await at.ask("3", "prompt", { text: "two" });
  await at.ask("4", "pause");
  const paused = await at.state();
  expect(paused).toMatchObject({ isStreaming: false, isSettled: false, queuedMessageCount: 2 });
  expect(at.turns.idle).toBe(false);
  expect(at.answerTo("4")?.result).toEqual({ pausedAt: paused.pausedAt });
  await at.ask("5", "resume");
  await at.quiet();
  expect(at.told()).toEqual([
    "paused",
    "waits: one",
    "waits: one, two",
    "goes on",
    "waits: two",
    "begins",
    "user one",
    "waits: ",
    "user two",
    "assistant one+two",
    "ends",
    "2 completed settled",
    "3 completed settled",
    "settled",
  ]);

  // Another try begins at once, and is held before it asks the model; a stop ends it there.
  const broken = chat(async (run) => {
    await run.step();
    say(run, reply("", { stopReason: "error", errorMessage: "no luck" }));
  });
  await broken.ask("1", "prompt", { text: "one" });
  await broken.ask("2", "pause");
  await broken.ask("3", "prompt", { text: "/retry" });
  expect((await broken.state()).isStreaming).toBe(true);
  await broken.ask("4", "abort");
  await at.quiet();
  expect(broken.told().slice(-5)).toEqual([
    "begins",
    "assistant aborted",
    "ends",
    "3 aborted settled",
    "settled",
  ]);
  expect((await broken.state()).pausedAt).toBeNumber();
});

test("another try asks the last request again; after a whole reply there is nothing to try", async () => {
  const runs: Pick<Run, "messages" | "again">[] = [];
  const at = chat(async (run) => {
    runs.push({ messages: run.messages, again: run.again });
    if (run.again) return say(run, reply("here"));
    throw new Error("The line is dead.");
  });
  await at.ask("0", "prompt", { text: "/retry" });
  await at.ask("1", "prompt", { text: "one", images: [PICTURE] });
  await at.quiet();
  // A failure the harness had no reply for stands in the chat as one.
  expect(at.turns.file.messages.at(-1)).toMatchObject({
    role: "assistant",
    provider: "p",
    model: "m",
    stopReason: "error",
    errorMessage: "The line is dead.",
  });
  expect(at.events()).toContainEqual({
    type: "prompt_result",
    requestId: "1",
    agentInvoked: true,
    status: "error",
    error: { message: "The line is dead.", provider: "p", model: "m", retryable: false },
    sessionSettled: true,
  });
  await at.ask("2", "prompt", { text: "/retry" });
  await at.quiet();
  await at.ask("3", "prompt", { text: "/retry" });
  const asked = [{ text: "one", images: [PICTURE] }];
  expect(runs).toEqual([
    { messages: asked, again: false },
    { messages: asked, again: true },
  ]);
  expect(["0", "2", "3"].map((id) => at.answerTo(id)?.result)).toEqual([
    { resultFollows: false },
    { resultFollows: true },
    { resultFollows: false },
  ]);
  expect(at.turns.file.messages.map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "assistant",
  ]);
});

test("a page that joins is shown what is live, and a chat begun anew leaves the old one as it was", async () => {
  const at = chat(async (run) => {
    run.emit({ type: "message_start", message: reply("half") });
    await new Promise<void>((resolve) => run.signal.addEventListener("abort", () => resolve()));
    // Too late: the run is over for the chat by the time this comes.
    setTimeout(() => say(run, reply("whole")), 2);
  });
  await at.ask("1", "prompt", { text: "one" });
  await at.ask("2", "live_events");
  expect(at.answerTo("2")?.result).toMatchObject({
    events: [{ type: "message_start", message: { content: [{ text: "half" }] } }],
  });
  const before = at.turns.file;
  await at.ask("3", "new_session");
  await Bun.sleep(10);
  expect(at.answerTo("3")?.result).toEqual({ cancelled: false });
  expect(before.messages.map(textOf)).toEqual(["one", "half"]);
  const now = await at.state();
  expect(now.sessionId).not.toBe(before.id);
  expect(now).toMatchObject({ messageCount: 0, leafId: null, isSettled: true });
  await at.ask("4", "set_session_name", { name: " My chat " });
  expect((await at.state()).sessionName).toBe("My chat");
  expect(at.events().at(-1)).toEqual({
    type: "session_info_update",
    sessionId: now.sessionId,
    title: "My chat",
  });
});

test("what goes with a message is found before it is answered, and a stop ends the search", async () => {
  const got: (string | null)[] = [];
  const over: string[][] = [];
  const at = chat(
    async (run) => {
      got.push(run.background);
      if (got.length === 1) throw new Error("cut off");
      say(run, reply("read"));
    },
    undefined,
    {
      background: async ([message], signal) => {
        if (message?.text === "slow")
          await new Promise((_, stopped) => signal.addEventListener("abort", stopped));
        return `about ${message?.text}`;
      },
      answered: (messages) => over.push(messages.map(({ role }) => role)),
    },
  );
  await at.ask("1", "prompt", { text: "tea" });
  await at.quiet();
  await at.ask("2", "prompt", { text: "/retry" });
  await at.quiet();
  await at.ask("3", "prompt", { text: "slow" });
  await at.ask("4", "abort");
  await at.quiet();
  expect(got).toEqual(["about tea", "about tea"]);
  expect(over).toEqual([["user", "assistant"], ["assistant"], ["user", "assistant"]]);
  expect(at.turns.file.messages.at(-1)).toMatchObject({ stopReason: "aborted" });
});

test("a chat that ends stops what runs, and keeps it", async () => {
  const at = chat(async (run) => {
    run.emit({ type: "message_start", message: reply("half") });
    await new Promise<void>((resolve) => run.signal.addEventListener("abort", () => resolve()));
  });
  await at.ask("1", "prompt", { text: "one" });
  at.end();
  await at.served;
  // Not "Stopped": nobody pressed Stop.
  expect(at.turns.file.messages.at(-1)).toMatchObject({
    stopReason: "aborted",
    errorMessage: "The chat's program ended",
  });
});

test("a chat does not rest while its harness sums it up, and is not handed back under a command that runs", async () => {
  const [summary, command] = [held(), held()];
  const at = chat(
    async (run) => say(run, reply("yes")),
    () => command.wait,
  );
  expect(at.turns.idle).toBe(true);
  const summed = at.turns.alone(() => summary.wait);
  await at.ask("1", "prompt", { text: "one" });
  expect(await at.state()).toMatchObject({ isStreaming: false, isSettled: false });
  await at.ask("2", "remove_queued_message", { message: "one", queue: "steering" });
  await at.quiet();
  expect(at.told()).toEqual(["waits: one", "waits: ", "1 aborted"]);
  summary.finish();
  await summed;
  expect(at.told().at(-1)).toBe("settled");
  expect(await at.state()).toMatchObject({ isSettled: true });

  const ran = at.ask("3", "bash", { command: "make" });
  await at.quiet();
  expect(at.turns.idle).toBe(false);
  command.finish();
  await ran;
  await at.quiet();
  expect(at.turns.idle).toBe(true);
});

test("what nobody asked for is told to nobody, and ends for whatever is said or asked meanwhile", async () => {
  const at = chat(async (run) => say(run, reply("yes")));
  const ends: string[] = [];
  /** Goes on until it is stopped. */
  const unasked = (name: string): Promise<void> =>
    at.turns.alone(
      async (signal) => {
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        ends.push(name);
      },
      { unasked: true },
    );
  await at.turns.alone(async () => undefined, { unasked: true });
  expect(at.told()).toEqual([]);

  const first = unasked("for a message");
  expect(await at.state()).toMatchObject({ isStreaming: false, isSettled: false });
  await at.ask("1", "prompt", { text: "one" });
  await first;
  await at.quiet();
  expect(at.told()).toEqual([
    "waits: one",
    "waits: ",
    "begins",
    "user one",
    "assistant yes",
    "ends",
    "1 completed settled",
    "settled",
  ]);

  void unasked("for a summary");
  expect(await at.turns.alone(async () => "summed up")).toBe("summed up");
  void unasked("for a run of the harness's");
  at.turns.begin(async (run) => say(run, reply("it is done")));
  await at.quiet();
  void unasked("for another try");
  await at.ask("2", "prompt", { text: "/retry" });
  void unasked("for a pause");
  await at.ask("3", "pause");
  await at.quiet();
  expect(ends).toEqual([
    "for a message",
    "for a summary",
    "for a run of the harness's",
    "for another try",
    "for a pause",
  ]);
});

test("a job that goes on beside the runs keeps the chat from its rest until it has ended, with a run of its own or without", async () => {
  let works = true;
  const at = chat(async (run) => say(run, reply("yes")), undefined, { works: () => works });
  await at.ask("1", "prompt", { text: "one" });
  await at.quiet();
  expect(at.told().slice(-2)).toEqual(["ends", "1 completed"]);
  expect(await at.state()).toMatchObject({
    isStreaming: false,
    hasPendingAsyncWork: true,
    isSettled: false,
  });
  expect(at.turns.idle).toBe(false);
  // Another of its jobs has ended.
  at.turns.settle();
  await at.quiet();
  expect(at.told()).not.toContain("settled");

  works = false;
  at.turns.begin(async (run) => {
    // Told beside the run it began, whose end is the chat's rest.
    at.turns.settle();
    say(run, reply("it is done"));
  });
  await at.quiet();
  expect(at.told().slice(-4)).toEqual(["begins", "assistant it is done", "ends", "settled"]);
  expect(await at.state()).toMatchObject({ hasPendingAsyncWork: false, isSettled: true });

  works = true;
  await at.ask("2", "prompt", { text: "two" });
  await at.quiet();
  works = false;
  at.turns.settle();
  at.turns.settle();
  await at.quiet();
  expect(at.told().slice(-3)).toEqual(["ends", "2 completed", "settled"]);
});

test("a chat goes back to an earlier message, which comes back for the box, and keeps the model it is set to", async () => {
  const wentBack: unknown[] = [];
  const at = chat(
    async (run) => say(run, reply("answered", { provider: "p", model: "m" })),
    undefined,
    { wentBack: async () => void wentBack.push(at.turns.file.messages.length) },
  );
  const asks = (id: string, text: string, images?: (typeof PICTURE)[]) =>
    at.ask(id, "prompt", { text, ...(images === undefined ? {} : { images }) });
  const { file } = at.turns;
  file.append({ type: "model_change", model: "p/other" });
  await asks("1", "one");
  await at.quiet();
  file.append({ type: "model_change", model: "p/m" });
  await asks("2", "two", [PICTURE]);
  await at.quiet();
  const saidAs = (text: string) =>
    file.entries.find((entry) => entry.type === "message" && textOf(entry.message) === text)?.id;
  const [second, first] = [saidAs("two [image]"), saidAs("one")];

  await at.ask("3", "navigate_tree", { entryId: second });
  expect(at.answerTo("3")?.result).toEqual({
    cancelled: false,
    leafId: file.leafId,
    editorText: "two",
    editorImages: [PICTURE],
  });
  expect(wentBack).toEqual([2]);
  expect(at.events().at(-2)).toEqual({ type: "leaf_changed", leafId: file.leafId, atEnd: false });
  // It is set to that model there too: nothing says so again.
  expect(file.entries.filter(({ type }) => type === "model_change")).toHaveLength(2);
  await asks("4", "instead");
  await at.quiet();
  expect(file.messages.map(textOf)).toEqual(["one", "answered", "instead", "answered"]);

  // To before the first message, where the chat was set to another model.
  await at.ask("5", "navigate_tree", { entryId: first });
  expect(at.answerTo("5")?.result).toMatchObject({ editorText: "one", editorImages: [] });
  expect(
    file.entries.map((entry) => (entry.type === "model_change" ? entry.model : entry.type)),
  ).toEqual(["p/other", "custom", "p/m"]);
  await at.ask("6", "navigate_tree", { entryId: "no such" });
  expect(at.answerTo("6")).toMatchObject({ error: { message: "The chat has no such message." } });
  expect(at.told().at(-1)).toBe("settled");
});

test("a chat does not go back while it is at work, and says what is in its context", async () => {
  const { promise: until, resolve: end } = Promise.withResolvers<void>();
  const at = chat(async (run) => {
    say(
      run,
      reply("answered", {
        content: [
          { type: "toolCall", id: "1", name: "read", arguments: {} },
          { type: "text", text: "read" },
        ],
        usage: {
          input: 5,
          output: 3,
          cacheRead: 100,
          cacheWrite: 7,
          totalTokens: 115,
          cost: { total: 0.25 },
        },
      }),
    );
    await until;
  });
  await at.ask("1", "prompt", { text: "one" });
  await at.quiet();
  const { file } = at.turns;
  await at.ask("2", "navigate_tree", { entryId: file.leafId });
  expect(at.answerTo("2")).toMatchObject({ error: { code: "session_busy" } });
  await at.ask("3", "get_session_stats");
  expect(at.answerTo("3")?.result).toEqual({
    sessionFile: file.path,
    userMessages: 1,
    assistantMessages: 1,
    toolCalls: 1,
    tokens: { input: 5, output: 3, cacheRead: 100, cacheWrite: 7 },
    premiumRequests: 0,
    cost: 0.25,
  });
  end();
});
