// One question at a time in the Qt app (`qml/vendor/round.mjs`): the web's own rules and run, as they are now, over what
// stands for its client, its kept boxes and its clock (`qml/roundlink.mjs`).
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as chatHost from "../../../packages/contracts/src/chat-host/host-requests";
import {
  ChatSessionPort,
  type WaitingQuestion,
  WORK_THREAD_ANSWERED_IN_CHAT,
  WORK_THREAD_WITHDRAWN,
  WorkThreadsPort,
} from "../../../packages/contracts/src/index";
import * as types from "../../ui/src/panels/workbench/questionTypes";
import * as web from "../../ui/src/panels/workbench/round";
import { waitingIn } from "../../ui/src/panels/workbench/waitingQuestions";
import * as link from "../qml/roundlink.mjs";
import * as qt from "../qml/vendor/round.mjs";
import { ROUND, roundCode } from "./round-qt";

const asked = (id: string, more: object = {}): WaitingQuestion =>
  ({
    thread: `t-${id}`,
    title: id,
    chat: "chat-a",
    chatTitle: "A chat",
    ask: "e2",
    askedAt: 1,
    question: { id, question: `${id}?`, options: [{ label: "Left" }, { label: "Right" }] },
    ...more,
  }) as WaitingQuestion;
const items = (...ids: string[]) =>
  qt.itemsOf(
    [],
    ids.map((id) => asked(id)),
    () => "decide",
    0,
  ).answer;

test("it is made of the files as they are (`bun tools/round-qt.ts`)", async () => {
  expect(readFileSync(ROUND, "utf8")).toBe(await roundCode());
});

test("what stands for the web's modules has their names and rules", () => {
  expect(link.WorkThreadsPort).toBe(WorkThreadsPort.name);
  expect(link.ChatSessionPort).toBe(ChatSessionPort.name);
  expect(link.QUESTION_TYPES).toEqual([...types.QUESTION_TYPES]);
  expect(link.WORK_THREAD_ANSWERED_IN_CHAT).toBe(WORK_THREAD_ANSWERED_IN_CHAT);
  expect(link.WORK_THREAD_WITHDRAWN).toBe(WORK_THREAD_WITHDRAWN);
  for (const method of ["ui.ask", "ui.form", "ui.confirm", "ui.select", "ui.input", "ui.editor"])
    expect(link.isOmpQuestion({ method })).toBe(chatHost.isOmpQuestion({ method } as never));
  const chats = ["chat-a", "chat-b"].map((threadId) => ({
    threadId,
    title: null,
    folder: null,
    requests: [{ id: "q", method: "ui.ask" }],
  }));
  const waiting = [
    asked("a"),
    asked("b", { chat: "chat-b" }),
    asked("c", { chat: null }),
    asked("d"),
  ];
  const typeOf = ({ title }: WaitingQuestion) => (title === "d" ? "do" : "tell") as "do" | "tell";
  const all = web.itemsOf(chats as never, waiting, typeOf, 0);
  expect(qt.itemsOf(chats, waiting, typeOf, 0)).toEqual(all);
  const shares = { "t-b": { with: ["chat-a"] }, "t-c": { with: ["chat-a"] } };
  for (const chat of ["chat-a", "chat-b", "chat-c"])
    for (const known of [shares, {}])
      expect(link.waitingIn(chat, all, known)).toEqual(
        waitingIn(chat as never, all, known as never),
      );
});

describe("a round over the desktop's own calls", () => {
  let now = 0;
  let waits: { at: number; act: () => void }[] = [];
  /** Lets `ms` go by: what waits for a time that comes runs, and what it promised. */
  const pass = async (ms: number): Promise<void> => {
    now += ms;
    const due = waits.filter(({ at }) => at <= now);
    waits = waits.filter((wait) => !due.includes(wait));
    for (const { act } of due) act();
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  };
  interface Call {
    readonly name: string;
    readonly args: Record<string, unknown>;
    readonly then: (answer: unknown) => void;
    readonly fail: (words: string) => void;
  }
  let calls: Call[] = [];
  let boxes: Record<string, string> = {};
  /** What went to a thread as a message. */
  let said: [string, string][] = [];
  const client = () =>
    link.clientOf({
      call: (
        port: string,
        method: string,
        args: Call["args"],
        then: Call["then"],
        fail: Call["fail"],
      ) => calls.push({ name: `${port}.${method}`, args, then, fail }),
      post: (method: string, args: Call["args"], then: Call["then"], fail: Call["fail"]) =>
        calls.push({ name: `post ${method}`, args, then, fail }),
      keep: (key: string, change: (held: string) => string) => {
        boxes[key] = change(boxes[key] ?? "");
      },
      look: (key: string, hear: (held: string) => void) => hear(boxes[key] ?? ""),
      before: (key: string, text: string) => {
        boxes[key] = [text, boxes[key] ?? ""].filter((each) => each !== "").join("\n\n");
      },
      message: (thread: string, text: string) => said.push([thread, text]),
    });
  const left = (run: { getSnapshot(): { left: { key: string }[] } }) =>
    run.getSnapshot().left.map(({ key }) => key);

  beforeEach(() => {
    now = 0;
    waits = [];
    calls = [];
    boxes = {};
    said = [];
    link.runOn({
      start: (ms: number, act: () => void) => {
        const wait = { at: now + ms, act };
        waits.push(wait);
        return wait;
      },
      stop: (wait: (typeof waits)[number]) => {
        waits = waits.filter((each) => each !== wait);
      },
    });
  });

  test("an answer brings the next question, and goes as a post once it can no longer be taken back", async () => {
    const run = new qt.RoundRun(client(), () => undefined);
    run.heard(items("a", "b"));
    run.change(qt.withChoice(qt.EMPTY_DRAFT, "Left", false));
    await pass(5_000);
    expect(left(run)).toEqual(["t-a:e2:a", "t-b:e2:b"]);
    run.answer({ picked: ["Left"], skipped: false });
    expect(left(run)).toEqual(["t-b:e2:b"]);
    run.takeBack();
    await pass(5_000);
    expect(calls).toEqual([]);
    run.answer({ picked: ["Right"], skipped: false });
    await pass(5_000);
    expect(calls.map(({ name, args }) => [name, args])).toEqual([
      [
        "post answer",
        { id: "t-a", ask: "e2", questionId: "a", answer: { picked: ["Right"], skipped: false } },
      ],
    ]);
    calls[0]?.then({});
    await pass(0);
    expect(run.getSnapshot().held).toBeNull();
  });

  test("refused, it is back with its words when it still waits, and they are kept once the round was left", async () => {
    const lost: string[] = [];
    const run = new qt.RoundRun(client(), (reason: string) => lost.push(reason));
    run.heard(items("a"));
    run.answer({ picked: [], typed: "Up", skipped: false });
    run.close();
    calls[0]?.fail("No room");
    await pass(0);
    expect(calls[1]?.name).toBe("A0.threads.waiting");
    calls[1]?.then({ questions: [asked("a")] });
    await pass(0);
    expect(lost).toEqual([
      "An answer did not go through: No room. Its question still waits for you.",
    ]);
    expect(JSON.parse(boxes["answers:t-a:e2"] ?? "")).toMatchObject({ a: { typed: "Up" } });
  });

  test("one that ends while it is written to stays; given, its words go to its thread, left, into its box", async () => {
    const lost: string[] = [];
    const run = new qt.RoundRun(client(), (reason: string) => lost.push(reason));
    run.heard(items("a", "b"));
    run.change({ ...qt.EMPTY_DRAFT, typed: "Up" });
    run.heard(items("b"));
    expect(left(run)).toEqual(["t-a:e2:a", "t-b:e2:b"]);
    expect(qt.lineOf(run.getSnapshot())).toBe("No longer asked: your words go to its thread");
    run.answer({ picked: [], typed: "Up", skipped: false });
    await pass(5_000);
    calls[0]?.fail("It no longer waits");
    await pass(0);
    calls[1]?.then({ questions: [asked("b")] });
    await pass(0);
    expect(said).toEqual([["t-a", "> a?\n\nUp"]]);
    run.change({ ...qt.EMPTY_DRAFT, typed: "Down" });
    run.heard([]);
    run.close();
    expect(boxes["reply:t-b"]).toBe("> b?\n\nDown");
    expect(lost).toEqual([]);
  });

  test("a question with a time waits from the first letter on; one moved for good goes at once", async () => {
    const run = new qt.RoundRun(client(), () => undefined);
    const clock = { at: 60_000, pick: "Left", undo: "Say so." };
    const place = { id: "t-a", ask: "e2", questionId: "a" };
    run.heard(
      qt.itemsOf(
        [],
        [asked("a")],
        () => "decide",
        0,
        () => clock,
      ).answer,
    );
    run.change({ ...qt.EMPTY_DRAFT, typed: "N" });
    expect(calls.map(({ name, args }) => [name, args])).toEqual([
      ["A0.threads.stopQuestionClock", place],
    ]);
    run.move("tell", true);
    expect(calls[1]).toMatchObject({
      name: "A0.threads.setQuestionType",
      args: { ...place, type: "tell" },
    });
  });

  test("what the round says is the web's", () => {
    const at = new Date(2026, 11, 28, 20, 5).getTime();
    expect(qt.reminders(at)).toEqual([...web.reminders(at)]);
    expect(qt.reminderDays(at)).toEqual([...web.reminderDays(at)]);
    for (const counts of [
      { decide: 2, tell: 1, do: 3 },
      { decide: 0, tell: 1, do: 0 },
      { decide: 0, tell: 0, do: 0 },
    ])
      expect(qt.chatOffer(counts, true)).toEqual(web.chatOffer(counts, true));
  });
});
