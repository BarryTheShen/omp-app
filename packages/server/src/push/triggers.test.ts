import { expect, test } from "bun:test";
import type { ThreadId } from "@omp-app/contracts";
import type { PushMessage } from "./service";
import { type JobNews, watchForPush } from "./triggers";

/** A server with chats, a clock the test moves, and the pushes sent. */
function world(before: readonly string[] = [], alreadyWaiting: readonly string[] = []) {
  const sent: PushMessage[] = [];
  const waiting = new Set<string>(alreadyWaiting);
  let kept = before;
  const watchers = new Map<string, number>();
  let waitingListener: () => void = () => {};
  let turnListener: (id: ThreadId) => void = () => {};
  let newsListener: (news: JobNews) => void = () => {};
  let completion = true;
  let newest = 0;
  let shown = 0;
  const timers: { run: () => void; at: number }[] = [];
  let now = 0;
  const stop = watchForPush({
    send: async (message) => {
      sent.push(message);
    },
    running: () => [{ threadId: "t-1" as ThreadId }, { threadId: "t-2" as ThreadId }],
    waitingFor: (id) => waiting.has(id),
    onWaitingChange: (listener) => {
      waitingListener = listener;
      return () => {};
    },
    onTurnEnd: (listener) => {
      turnListener = listener;
      return () => {};
    },
    ofAgent: (id) => id.startsWith("agent-"),
    onNews: (listener) => {
      newsListener = listener;
      return () => {};
    },
    watchers: (id) => watchers.get(id) ?? 0,
    newest: () => newest,
    shown: () => shown,
    titleOf: async (id) => (id === "t-1" ? "Fix the build" : null),
    completionOn: async () => completion,
    told: {
      before,
      keep: (threadIds) => {
        kept = threadIds;
      },
    },
    graceMs: 8_000,
    timers: {
      set: (run, ms) => {
        const timer = { run, at: now + ms };
        timers.push(timer);
        return timer;
      },
      clear: (handle) =>
        timers.splice(timers.indexOf(handle as { run: () => void; at: number }), 1),
    },
  });
  const advance = async (ms: number) => {
    now += ms;
    for (const timer of timers.filter((each) => each.at <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.run();
    }
    await Bun.sleep(5);
  };
  return {
    sent,
    kept: () => kept,
    stop,
    advance,
    ask: (id: string) => {
      waiting.add(id);
      waitingListener();
    },
    answer: (id: string) => {
      waiting.delete(id);
      waitingListener();
    },
    endTurn: async (id: string) => {
      turnListener(id as ThreadId);
      await Bun.sleep(5);
    },
    job: async (says: string, news: Partial<JobNews> = {}) => {
      const chat = "agent-1" as ThreadId;
      newsListener({ title: "Mail: Boards", says, chat, done: false, still: () => true, ...news });
      // `completion.notify` is read first.
      await Bun.sleep(5);
    },
    watch: (id: string, count: number) => watchers.set(id, count),
    says: (event: number) => {
      newest = event;
    },
    shows: (event: number) => {
      shown = event;
    },
    completionOff: () => {
      completion = false;
    },
  };
}

test("a chat that starts waiting while no page shows it is pushed after the grace, once, opening that chat", async () => {
  const w = world();
  w.ask("t-1");
  w.ask("t-1");
  await w.advance(7_999);
  expect(w.sent).toEqual([]);
  await w.advance(1);
  expect(w.sent).toEqual([
    { title: "Fix the build", body: "Waiting for you", chat: "t-1", tag: "chat-t-1" },
  ]);
});

test("a server that takes over pushes no chat again that was told of, and one that asked in between by itself", async () => {
  const first = world();
  first.ask("t-1");
  await first.advance(8_000);
  first.ask("t-2");
  // Replaced before the second was told.
  first.stop();
  expect(first.kept()).toEqual(["t-1"]);

  const next = world(first.kept(), ["t-1", "t-2"]);
  await next.advance(8_000);
  await next.advance(8_000);
  expect(next.sent.map((each) => each.chat)).toEqual(["t-2"]);
  expect(next.kept()).toEqual(["t-1", "t-2"]);

  // Its next question is told of again.
  next.answer("t-1");
  next.ask("t-1");
  await next.advance(8_000);
  expect(next.sent.map((each) => each.chat)).toEqual(["t-2", "t-1"]);
});

test("nothing is pushed for a chat a page shows, or one answered within the grace", async () => {
  const w = world();
  w.watch("t-1", 1);
  w.ask("t-1");
  w.ask("t-2");
  w.answer("t-2");
  await w.advance(10_000);
  expect(w.sent).toEqual([]);
});

test("a turn's end is pushed as omp's Complete unless completion.notify is off; untitled chats say A chat", async () => {
  const w = world();
  await w.endTurn("t-2");
  await w.advance(8_000);
  expect(w.sent).toEqual([{ title: "A chat", body: "Complete", chat: "t-2", tag: "chat-t-2" }]);
  w.completionOff();
  await w.endTurn("t-1");
  await w.advance(8_000);
  expect(w.sent).toHaveLength(1);
});

test("an agent's chat is pushed for what its job came to, not for each turn's end", async () => {
  const { sent, advance, endTurn, job, watch, completionOff } = world();
  await endTurn("agent-1");
  await job("Asks you: Which board?");
  await advance(8_000);
  expect(sent).toEqual([
    {
      title: "Mail: Boards",
      body: "Asks you: Which board?",
      chat: "agent-1",
      tag: "chat-agent-1",
    },
  ]);
  // Answered within the grace, or its chat on a screen: nothing more to tell.
  await job("Asks you: And then?", { still: () => false });
  await advance(8_000);
  watch("agent-1", 1);
  await job("Failed: It ended without a result.");
  await advance(8_000);
  await advance(22_000);
  expect(sent).toHaveLength(1);
  // One that never had a chat opens the app.
  await job("Failed: It could not begin.", { chat: null });
  await advance(8_000);
  expect(sent[1]).toMatchObject({ title: "Mail: Boards", path: "/" });
  expect(sent[1]).not.toHaveProperty("chat");
  // Its end is a turn's end to omp's `completion.notify`.
  watch("agent-1", 0);
  await job("Done", { done: true });
  await advance(8_000);
  expect(sent[2]).toMatchObject({ body: "Done", chat: "agent-1" });
  completionOff();
  await job("Done", { done: true });
  await advance(8_000);
  expect(sent).toHaveLength(3);
});

test("a turn's end is pushed when the page that had the chat open never showed it: its link was gone without a word", async () => {
  const { sent, advance, endTurn, watch, says, shows } = world();
  watch("t-1", 1);
  says(40);
  shows(31);
  await endTurn("t-1");
  await advance(8_000);
  expect(sent).toEqual([]);
  // The link's silence shows by the second look.
  watch("t-1", 0);
  await advance(22_000);
  expect(sent.map((each) => each.body)).toEqual(["Complete"]);
});

test("a turn's end that was on a screen is not pushed, also when that page is left right after", async () => {
  const { sent, advance, endTurn, watch, says, shows } = world();
  watch("t-1", 1);
  says(40);
  await endTurn("t-1");
  shows(41);
  watch("t-1", 0);
  await advance(8_000);
  // Shown between the two looks.
  watch("t-1", 1);
  says(60);
  await endTurn("t-1");
  await advance(8_000);
  shows(60);
  watch("t-1", 0);
  await advance(22_000);
  expect(sent).toEqual([]);
});
