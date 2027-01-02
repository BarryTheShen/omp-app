import { type AppClient, LinkLost } from "@omp-app/client";
import type { WaitingQuestion } from "@omp-app/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const device = vi.hoisted(() => new Map<string, string>());
vi.mock("idb-keyval", async () => (await import("../../chat/fakeKeeper")).fakeStore(device));

import { changeKept } from "./kept";
import { EMPTY_DRAFT, IN_ITS_BOX, itemsOf, type ThreadItem, TO_ITS_THREAD } from "./round";
import { RoundRun, TAKE_BACK_MS } from "./roundRun";

const asked = (id: string, multi = false): WaitingQuestion =>
  ({
    thread: `t-${id}`,
    title: id,
    chat: "chat-a",
    chatTitle: "A chat",
    ask: "e2",
    askedAt: 1,
    question: { id, question: `${id}?`, options: [{ label: "Left" }, { label: "Right" }], multi },
  }) as WaitingQuestion;
const items = (...ids: string[]) =>
  itemsOf(
    [],
    ids.map((id) => asked(id)),
    () => "decide",
    0,
  ).answer;

/** A server that keeps drafts, and what it was told of the questions; `refuses`: why it takes no answer. */
function server(drafts = new Map<string, string>()) {
  const told: unknown[] = [];
  /** The questions whose clock was stopped. */
  const stopped: string[] = [];
  const state = {
    refuses: null as string | Error | null,
    waits: ["a", "b", "c"],
    /** What the thread `t-a` has as its question's answer. */
    answered: null as string | null,
    /** Until when an answer is on its way. */
    line: Promise.resolve(),
  };
  const port = {
    get: async ({ scope }: { scope: { key: string } }) => {
      const text = drafts.get(scope.key);
      return { draft: text === undefined ? null : { text, revision: `r-${text}` } };
    },
    save: async ({ scope, draft }: { scope: { key: string }; draft: { text: string } }) => {
      drafts.set(scope.key, draft.text);
      return { revision: `r-${draft.text}` };
    },
    clear: async ({ scope }: { scope: { key: string } }) => {
      drafts.delete(scope.key);
      return { revision: null };
    },
    answer: async (args: { questionId: string; answer: unknown }) => {
      await state.line;
      if (state.refuses instanceof Error) throw state.refuses;
      if (state.refuses !== null) throw new Error(state.refuses);
      told.push([args.questionId, args.answer]);
    },
    read: async () => ({
      entries:
        state.answered === null
          ? []
          : [
              {
                type: "answer",
                ask: "e2",
                questionId: "a",
                answer: { picked: [], typed: state.answered, skipped: false },
              },
            ],
    }),
    message: async ({ id, text }: { id: string; text: string }) => {
      told.push([id, text]);
      return { id };
    },
    putAway: async (args: { questionId: string; until: number }) =>
      void told.push([args.questionId, args.until]),
    setQuestionType: async (args: { questionId: string; type: string }) => {
      if (state.refuses !== null) throw new Error(String(state.refuses));
      told.push([args.questionId, args.type]);
    },
    stopQuestionClock: async ({ questionId }: { questionId: string }) =>
      void stopped.push(questionId),
    waiting: async () => ({ questions: state.waits.map((id) => asked(id)) }),
  };
  const client = {
    port: () => port,
    connectionState: "open",
    noteSend: () => undefined,
    noteTrace: () => undefined,
    hasCapability: () => false,
  } as unknown as AppClient;
  return { client, drafts, told, stopped, state };
}
const left = (run: RoundRun) =>
  run.getSnapshot()?.left.map((item) => (item as ThreadItem).asked.question.id);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** What a tap on an answer makes. */
const marked = (label: string) => ({ ...EMPTY_DRAFT, picked: [label] });

beforeEach(() => {
  device.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

test("an answer brings the next question, and goes once it can no longer be taken back", async () => {
  const { client, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  run.answer({ picked: ["Left"], skipped: false });
  expect([left(run), told]).toEqual([["b"], []]);
  await wait(TAKE_BACK_MS);
  expect(told).toEqual([["a", { picked: ["Left"], skipped: false }]]);
  expect(run.getSnapshot()?.held).toBeNull();
});

test("a question that goes as what it asks for was done says so; one that did not come about was answered elsewhere", () => {
  for (const [did, says] of [
    [["Allowed"], "Allowed"],
    [["Allowed", null], "Answered elsewhere"],
    [[], "Answered elsewhere"],
  ] as const) {
    const run = new RoundRun(server().client, () => undefined);
    run.heard(items("a", "b", "c"));
    const first = run.getSnapshot()?.left[0]?.key ?? "";
    for (const words of did) run.did(first, words);
    // Another that goes meanwhile changes nothing.
    run.heard(items("a", "c"));
    expect(run.getSnapshot()?.told).toBeNull();
    run.heard(items("c"));
    expect(run.getSnapshot()?.told).toBe(says);
    run.heard(items());
    expect(run.getSnapshot()?.told).toBe("Answered elsewhere");
  }
});

test("an answer only marked stays on the screen, and leaving sends nothing", async () => {
  const { client, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  run.change(marked("Left"));
  run.change(marked("Right"));
  await wait(TAKE_BACK_MS);
  expect(left(run)).toEqual(["a", "b"]);
  run.close();
  await wait(TAKE_BACK_MS);
  expect(told).toEqual([]);
});

test("a question that goes ahead by itself waits from the first letter written, and from a tap on", async () => {
  const clock = { at: 60_000, pick: "Left", undo: "Say so." };
  const begin = () => {
    const { client, stopped } = server();
    const run = new RoundRun(client, () => undefined);
    run.heard(
      itemsOf(
        [],
        [asked("a"), asked("b")],
        () => "decide",
        0,
        ({ question }) => (question === "a" ? clock : null),
      ).answer.toReversed(),
    );
    return { run, stopped };
  };
  const written = begin();
  expect(left(written.run)?.[0]).toBe("a");
  written.run.change({ ...EMPTY_DRAFT, typed: "N" });
  written.run.change({ ...EMPTY_DRAFT, typed: "No" });
  await wait(0);
  // Once, not with every letter.
  expect(written.stopped).toEqual(["a"]);
  const tapped = begin();
  tapped.run.change(marked("Right"));
  await wait(0);
  // Only marked, and not given yet.
  expect(tapped.stopped).toEqual(["a"]);
  tapped.run.answer({ picked: ["Right"], skipped: false });
  // One without a time has nothing to stop.
  tapped.run.change({ ...EMPTY_DRAFT, typed: "N" });
  await wait(0);
  expect(tapped.stopped).toEqual(["a"]);
});

test("taken back it never went; the next answer sends the one before, and leaving sends the last", async () => {
  const { client, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b", "c"));
  run.skip();
  run.takeBack();
  await wait(TAKE_BACK_MS);
  expect([left(run), told]).toEqual([["a", "b", "c"], []]);
  run.skip();
  run.putAway(99);
  await wait(0);
  expect(told).toEqual([["a", { picked: [], skipped: true }]]);
  run.answer({ picked: ["Right"], skipped: false });
  run.close();
  await wait(0);
  expect(told.slice(1)).toEqual([
    ["b", 99],
    ["c", { picked: ["Right"], skipped: false }],
  ]);
});

test("a question moved out of the round leaves it, can be taken back, and goes after that; one that stays goes at once", async () => {
  const { client, told, state } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b", "c"));
  await run.move("do", false);
  expect([left(run), run.getSnapshot()?.held?.given]).toEqual([
    ["b", "c"],
    { kind: "moved", type: "do" },
  ]);
  run.takeBack();
  await wait(TAKE_BACK_MS);
  expect([left(run), told]).toEqual([["a", "b", "c"], []]);
  await run.move("do", false);
  await wait(TAKE_BACK_MS);
  expect(told).toEqual([["a", "do"]]);
  await run.move("tell", true);
  // The type it has already is no change.
  await run.move("decide", true);
  expect([left(run), told.slice(1)]).toEqual([["b", "c"], [["b", "tell"]]]);
  state.refuses = "No such question";
  await expect(run.move("tell", true)).rejects.toThrow("No such question");
});

test("an answer the server refuses comes back with its words; one answered elsewhere does not", async () => {
  const { client, state } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b", "c"));
  state.refuses = "No room";
  run.answer({ picked: [], typed: "Up", skipped: false });
  await wait(TAKE_BACK_MS);
  expect(left(run)).toEqual(["a", "b", "c"]);
  const round = run.getSnapshot();
  expect(round?.refused?.reason).toBe("No room");
  expect(round?.drafts["t-a:e2:a"]).toMatchObject({ typed: "Up" });
  state.waits = ["b", "c"];
  run.skip();
  await wait(TAKE_BACK_MS);
  expect(left(run)).toEqual(["b", "c"]);
});

test("written to as it was withdrawn, a question stays, and what is written goes to its thread", async () => {
  const { client, drafts, state, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  run.change({ ...EMPTY_DRAFT, typed: "Half an" });
  run.heard(items("b"));
  expect(left(run)).toEqual(["a", "b"]);
  run.change({ ...EMPTY_DRAFT, typed: "Half an answer" });
  state.waits = ["b"];
  state.refuses = 'The question "a" was already answered and sent';
  // Its own card, open on another device, put them in the thread's box as it ended.
  drafts.set("reply:t-a", "> a?\n\nHalf an answer");
  run.answer({ picked: [], typed: "Half an answer", skipped: false });
  await wait(TAKE_BACK_MS + 1_000);
  expect(told).toEqual([["t-a", "> a?\n\nHalf an answer"]]);
  expect(drafts.get("reply:t-a")).toBeUndefined();
  expect([left(run), run.getSnapshot()?.told]).toEqual([["b"], TO_ITS_THREAD]);
  await wait(TAKE_BACK_MS);
  expect(run.getSnapshot()?.told).toBeNull();
  // Nothing is left of it with a question nobody asks again.
  expect(drafts.get("answers:t-a:e2")).toBeUndefined();
});

test("a choice alone goes to the thread only when the chat went ahead with another", async () => {
  const { client, state, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b", "c"));
  state.waits = ["c"];
  state.refuses = 'The question "a" was already answered and sent';
  run.answer({ picked: ["Left"], skipped: false });
  await wait(TAKE_BACK_MS + 1_000);
  expect(told).toEqual([]);
  state.refuses = 'nobody had answered in time, so it just went ahead with "Right"';
  run.answer({ picked: ["Left"], skipped: false });
  await wait(TAKE_BACK_MS + 1_000);
  expect(told).toEqual([["t-b", "> b?\n\nLeft"]]);
});

test("an answer lost with the line, whose question no longer waits, is not said twice", async () => {
  const { client, state, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a"));
  state.waits = [];
  state.refuses = new LinkLost("The link was lost");
  run.answer({ picked: [], typed: "Up", skipped: false });
  await wait(TAKE_BACK_MS + 1_000);
  expect(told).toEqual([]);
});

test("a round left with words for a question nobody asks any more leaves them in its thread's reply box", async () => {
  const { client, drafts, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  run.change({ ...EMPTY_DRAFT, typed: "Half an" });
  run.heard(items("b"));
  run.lookAway();
  await wait(TAKE_BACK_MS + 1_000);
  expect([told, drafts.get("reply:t-a"), drafts.get("answers:t-a:e2")]).toEqual([
    [],
    "> a?\n\nHalf an",
    undefined,
  ]);
  // Back in the app, it says where they are.
  expect([left(run), run.getSnapshot()?.told]).toEqual([["b"], IN_ITS_BOX]);
});

test("what is written to a question that ended is on this device within a second, should the app end", async () => {
  const { client } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  run.change({ ...EMPTY_DRAFT, typed: "Half" });
  run.heard(items("b"));
  run.change({ ...EMPTY_DRAFT, typed: "Half an answer" });
  await wait(1_100);
  expect(device.get("work:answers:t-a:e2")).toContain("Half an answer");
});

test("words sent from the question's own thread while the round had it on the screen wait in no box", async () => {
  const { client, drafts, state } = server(
    new Map([
      ["answers:t-a:e2", JSON.stringify({ a: { picked: [], typed: "Half an", skipped: false } })],
      ["reply:t-a", "written before"],
    ]),
  );
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  await wait(100);
  expect(Object.values(run.getSnapshot()?.drafts ?? {})).toMatchObject([{ typed: "Half an" }]);
  state.answered = "Half an answer";
  run.heard(items("b"));
  run.lookAway();
  await wait(TAKE_BACK_MS + 1_000);
  expect(drafts.get("reply:t-a")).toBe("written before");
  expect(run.getSnapshot()?.told).toBeNull();
});

test("refused after the round was left, it is told, and the words are kept with the thread", async () => {
  const { client, state, drafts } = server();
  const lost: string[] = [];
  const run = new RoundRun(client, (reason) => lost.push(reason));
  run.heard(items("a"));
  await wait(0);
  state.refuses = "No room";
  run.answer({ picked: [], typed: "Up", skipped: false });
  run.close();
  await wait(1_000);
  expect(lost).toEqual(["Could not send an answer. No room. The question is still open."]);
  expect(JSON.parse(drafts.get("answers:t-a:e2") ?? "{}")).toMatchObject({ a: { typed: "Up" } });
});

test("words on their way are kept until the server has them: an app ended meanwhile asks with them there", async () => {
  const { client, drafts, state, told } = server();
  const line = Promise.withResolvers<void>();
  state.line = line.promise;
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a"));
  run.answer({ picked: [], typed: "A long answer", skipped: false });
  await wait(TAKE_BACK_MS + 1_000);
  expect(told).toEqual([]);
  // The app ends here; the next one hears the same question.
  const next = new RoundRun(server(drafts).client, () => undefined);
  next.heard(items("a"));
  await wait(10);
  expect(next.getSnapshot()?.drafts["t-a:e2:a"]?.typed).toBe("A long answer");
  line.resolve();
  await wait(1_000);
  expect(told).toHaveLength(1);
  expect(drafts.get("answers:t-a:e2")).toBeUndefined();
});

test("what was written in the thread's own card is there, and goes once it is sent", async () => {
  const { client, drafts, told } = server();
  const kept = { a: { ...EMPTY_DRAFT, typed: "Half an ans" }, z: { ...EMPTY_DRAFT, typed: "z" } };
  drafts.set("answers:t-a:e2", JSON.stringify(kept));
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  await wait(10);
  expect(run.getSnapshot()?.drafts["t-a:e2:a"]?.typed).toBe("Half an ans");
  run.answer({ picked: [], typed: "Half an answer", skipped: false });
  await wait(TAKE_BACK_MS + 1_000);
  expect(told).toHaveLength(1);
  expect(Object.keys(JSON.parse(drafts.get("answers:t-a:e2") ?? "{}"))).toEqual(["z"]);
});

test("half answers to two questions asked together are both kept", async () => {
  const { client, drafts } = server();
  const together = (id: string) => ({ ...asked(id), thread: "t-ab" }) as WaitingQuestion;
  const run = new RoundRun(client, () => undefined);
  run.heard(itemsOf([], [together("a"), together("b")], () => "decide", 0).answer);
  run.change({ ...EMPTY_DRAFT, typed: "First half" });
  run.toTheEnd();
  run.change({ ...EMPTY_DRAFT, typed: "Second half" });
  run.close();
  await wait(1_000);
  const kept = JSON.parse(drafts.get("answers:t-ab:e2") ?? "{}");
  expect(Object.values(kept).map((draft) => (draft as { typed: string }).typed)).toEqual(
    expect.arrayContaining(["First half", "Second half"]),
  );
});

test("written and left for a thread, it is kept there, and read again on the way back", async () => {
  const { client, drafts } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a"));
  await wait(10);
  run.change({ ...EMPTY_DRAFT, typed: "So far" });
  run.lookAway();
  await wait(1_000);
  expect(JSON.parse(drafts.get("answers:t-a:e2") ?? "{}")).toMatchObject({
    a: { typed: "So far" },
  });
  run.lookBack();
  await wait(10);
  expect(run.getSnapshot()?.drafts["t-a:e2:a"]?.typed).toBe("So far");
});

test("left from its thread, the round keeps no older words over those written there", async () => {
  const { client, drafts } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a"));
  await wait(10);
  run.change({ ...EMPTY_DRAFT, typed: "So far" });
  run.lookAway();
  await wait(1_000);
  const typed = (words: string) => ({ ...EMPTY_DRAFT, typed: words });
  void changeKept(client, "answers:t-a:e2", () => JSON.stringify({ a: typed("So far, and on") }));
  await wait(1_000);
  // What was said just before comes to it there.
  const [first] = items("a") as readonly ThreadItem[];
  if (first === undefined) throw new Error("a question");
  run.addWords(first, (draft) => ({ ...draft, typed: `${draft.typed} said` }));
  run.close();
  await wait(1_000);
  expect(JSON.parse(drafts.get("answers:t-a:e2") ?? "{}")).toEqual({
    a: { picked: [], typed: "So far, and on said", skipped: false },
  });
});

test("back in the app, what is typed and then said is all kept, though the round is left at once", async () => {
  const { client, drafts } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a"));
  await wait(10);
  run.change({ ...EMPTY_DRAFT, typed: "So far" });
  run.hide(true);
  await wait(1_000);
  run.hide(false);
  run.change({ ...EMPTY_DRAFT, typed: "So far, and on" });
  const [first] = items("a") as readonly ThreadItem[];
  if (first === undefined) throw new Error("a question");
  run.addWords(first, (draft) => ({ ...draft, typed: `${draft.typed} said` }));
  run.close();
  await wait(1_000);
  expect(JSON.parse(drafts.get("answers:t-a:e2") ?? "{}")).toMatchObject({
    a: { typed: "So far, and on said" },
  });
});

test("an app that ends while one writes has what was written, and what was just given, the next time", async () => {
  const { client, drafts, told } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  run.answer({ picked: [], typed: "Given", skipped: false });
  run.change({ ...EMPTY_DRAFT, typed: "Half an" });
  await wait(1_000);
  // Nobody else hears of half the words.
  expect([told, drafts.size]).toEqual([[], 0]);
  const next = new RoundRun(server().client, () => undefined);
  next.heard(items("a", "b"));
  await wait(10);
  expect(next.getSnapshot()?.drafts["t-a:e2:a"]?.typed).toBe("Given");
  next.toTheEnd();
  await wait(10);
  expect(next.getSnapshot()?.drafts["t-b:e2:b"]?.typed).toBe("Half an");
});

test("asked while the end shows, a question waits for the next round, or for the last to be taken back", async () => {
  const { client } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a"));
  run.skip();
  run.heard(items("b", "a"));
  expect(run.getSnapshot()?.endedAt).not.toBeNull();
  run.takeBack();
  expect(left(run)).toEqual(["a", "b"]);
});

test("words said for a question answered by then are not lost without a word", async () => {
  const { client } = server();
  const run = new RoundRun(client, () => undefined);
  run.heard(items("a", "b"));
  const [first, second] = items("a", "b") as readonly ThreadItem[];
  if (first === undefined || second === undefined) throw new Error("two questions");
  const add = () => ({ ...EMPTY_DRAFT, typed: "said" });
  expect(run.addWords(second, add)).toBe(true);
  run.skip();
  expect(run.getSnapshot()?.drafts["t-b:e2:b"]?.typed).toBe("said");
  expect(run.addWords(first, add)).toBe(false);
});

test("left and opened again before the answer is with the server, a round does not ask that question again", async () => {
  const { client, told, state } = server();
  const first = new RoundRun(client, () => undefined);
  first.heard(items("a", "b"));
  first.answer({ picked: ["Left"], skipped: false });
  first.close();
  const again = new RoundRun(client, () => undefined);
  again.heard(items("a", "b"));
  expect(left(again)).toEqual(["b"]);
  await wait(0);
  expect(told).toEqual([["a", { picked: ["Left"], skipped: false }]]);
  // One the server would not take waits again, for the next round too.
  state.refuses = "the thread is closed";
  again.answer({ picked: ["Right"], skipped: false });
  again.close();
  await wait(0);
  const third = new RoundRun(client, () => undefined);
  third.heard(items("b"));
  expect(left(third)).toEqual(["b"]);
});
