import type {
  OpenQuestionsChat,
  WaitingQuestion,
  WorkThreadQuestionType,
} from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import {
  answerOf,
  askedNow,
  asMessage,
  beginRound,
  boxed,
  chatOffer,
  EMPTY_DRAFT,
  endWords,
  follow,
  type Given,
  give,
  heldWords,
  IN_ITS_BOX,
  itemsOf,
  lineOf,
  offerWords,
  ompAnswered,
  placeIn,
  type Round,
  refuse,
  reminderDays,
  reminders,
  sent,
  setDraft,
  startingAt,
  takeBack,
  toTheEnd,
} from "./round";

const asked = (id: string, more: Partial<WaitingQuestion> = {}, multi = false): WaitingQuestion =>
  ({
    thread: `t-${id}`,
    title: `Thread ${id}`,
    chat: "chat-a",
    chatTitle: "A chat",
    ask: "e2",
    askedAt: 1,
    question: { id, question: `${id}?`, options: [{ label: "Left" }, { label: "Right" }], multi },
    ...more,
  }) as WaitingQuestion;
const stopped = {
  threadId: "chat-b",
  folder: null,
  title: "Stopped",
  requests: [{ id: "7", method: "ui.confirm", params: { title: "Go?", message: "" } }],
} as unknown as OpenQuestionsChat;

const NOW = new Date(2026, 11, 24, 15, 30).getTime();

test("asks what goes ahead by itself after all that waits for the person", () => {
  const clock = { at: NOW + 60_000, pick: "Left", undo: "Say so." };
  const { answer } = itemsOf(
    [],
    ["ahead", "decide", "tell"].map((id) => asked(id)),
    ({ question }) => (question.id === "tell" ? "tell" : "decide"),
    NOW,
    ({ question }) => (question === "ahead" ? clock : null),
  );
  expect(answer.map((item) => item.key)).toEqual([
    "t-decide:e2:decide",
    "t-tell:e2:tell",
    "t-ahead:e2:ahead",
  ]);
  expect(answer.at(-1)).toMatchObject({ clock });
});
/** A server that does not sort them. */
const unsorted = () => null;
const items = (...ids: string[]) =>
  itemsOf(
    [],
    ids.map((id) => asked(id)),
    unsorted,
    NOW,
  ).answer;
const picked = (label: string): Given => ({
  kind: "answer",
  answer: { picked: [label], skipped: false },
});
const names = (round: Round) => round.left.map(({ key }) => key.split(":").at(-1));
const NOBODY = new Set<string>();

describe("the order", () => {
  test("what stops a chat comes first, then the server's order; what is put away waits for its time", () => {
    const { answer: list, toDo } = itemsOf(
      [stopped],
      [asked("b"), asked("away", { until: NOW + 1 }), asked("back", { until: NOW - 1 })],
      unsorted,
      NOW,
    );
    expect(toDo).toEqual([]);
    expect(list.map(({ key }) => key)).toEqual(["omp:chat-b:7", "t-b:e2:b", "t-back:e2:back"]);
    expect(offerWords(list)).toEqual({ title: "Answer 3 questions", from: "from 2 chats" });
    expect(offerWords(list.slice(0, 1))).toEqual({
      title: "Answer 1 question",
      from: "from 1 chat",
    });
  });

  test("what is to decide comes before what only the person knows; what they have to do first stands apart", () => {
    const types: Record<string, WorkThreadQuestionType> = { a: "tell", b: "do", c: "decide" };
    const { answer, toDo } = itemsOf(
      [stopped],
      ["a", "b", "c"].map((id) => asked(id)),
      ({ question }) => types[question.id] ?? null,
      NOW,
    );
    expect(answer.map(({ key }) => key)).toEqual(["omp:chat-b:7", "t-c:e2:c", "t-a:e2:a"]);
    expect(toDo.map(({ key }) => key)).toEqual(["t-b:e2:b"]);
    expect(offerWords(answer)).toEqual({
      title: "Answer 3 questions",
      from: "2 to decide, 1 to tell, from 2 chats",
    });
    expect(askedNow({ answer, toDo }, false)).toBe(answer);
    expect(offerWords(askedNow({ answer, toDo }, true)).from).toBe(
      "2 to decide, 1 to tell, 1 to do, from 2 chats",
    );
  });

  test("one chat's are offered by their number and what they need, without the chat", () => {
    expect(chatOffer({ decide: 2, tell: 1, do: 0 }, true)).toEqual({
      title: "Answer 3 questions",
      from: "2 to decide, 1 to tell",
    });
    expect(chatOffer({ decide: 1, tell: 0, do: 0 }, false)).toEqual({
      title: "Answer 1 question",
      from: "",
    });
    expect(chatOffer({ decide: 0, tell: 0, do: 0 }, true)).toBeNull();
  });

  test("a thing to do opened in its list comes first, the others after it in the list's order", () => {
    const { toDo } = itemsOf(
      [],
      ["a", "b", "c"].map((id) => asked(id)),
      () => "do",
      NOW,
    );
    const from = (key: string) => startingAt(toDo, key).map((item) => item.asked.question.id);
    expect(from("t-b:e2:b")).toEqual(["b", "c", "a"]);
    // Done meanwhile: the list as it is.
    expect(from("t-gone:e2:gone")).toEqual(["a", "b", "c"]);
  });

  test("at the end: behind the last one, and still as many", () => {
    let round = give(beginRound(items("a", "b", "c"), NOW), picked("Left"), NOW);
    expect(placeIn(round)).toEqual({ at: 2, of: 3, done: 1 });
    round = toTheEnd(round);
    expect(names(round)).toEqual(["c", "b"]);
    expect(placeIn(round)).toEqual({ at: 2, of: 3, done: 1 });
    const last = give(round, picked("Left"), NOW);
    expect(toTheEnd(last)).toBe(last);
  });
});

describe("taking back", () => {
  test("the one answer, words and several picks come back as they were", () => {
    const back = takeBack(give(beginRound(items("a", "b"), NOW), picked("Left"), NOW));
    expect(names(back)).toEqual(["a", "b"]);
    expect(back).toMatchObject({ way: "back", held: null, done: [] });
    expect(back.drafts["t-a:e2:a"]).toMatchObject({ picked: ["Left"] });
    const written: Given = {
      kind: "answer",
      answer: { picked: [], typed: "Up", skipped: false },
    };
    expect(
      takeBack(give(beginRound(items("a"), NOW), written, NOW)).drafts["t-a:e2:a"],
    ).toMatchObject({ typed: "Up" });
    const several = beginRound(itemsOf([], [asked("m", {}, true)], unsorted, NOW).answer, NOW);
    expect(takeBack(give(several, picked("Left"), NOW)).drafts["t-m:e2:m"]).toMatchObject({
      picked: ["Left"],
    });
  });

  test("half an answer that a skip or a wait took the place of is there again", () => {
    const half = { ...EMPTY_DRAFT, typed: "Hal" };
    const round = setDraft(beginRound(items("a", "b"), NOW), "t-a:e2:a", half);
    const skipped: Given = { kind: "answer", answer: { picked: [], skipped: true } };
    const others = [
      { kind: "away", until: NOW + 1 },
      { kind: "moved", type: "do" },
    ] as const;
    for (const given of [skipped, ...others])
      expect(takeBack(give(round, given, NOW)).drafts["t-a:e2:a"]).toBe(half);
  });

  test("words put in a thread's box after the end leave the end as it was: it is celebrated once", () => {
    const ended = give(beginRound(items("a"), NOW), picked("Left"), NOW);
    expect(boxed(ended, "t-a:e2:a", NOW + 5_000)).toMatchObject({ endedAt: NOW, told: IN_ITS_BOX });
  });

  test("from the end the round goes on; what is sent cannot be taken back", () => {
    const ended = give(beginRound(items("a"), NOW), picked("Left"), NOW);
    expect(ended.endedAt).toBe(NOW);
    expect(takeBack(ended)).toMatchObject({ endedAt: null });
    const gone = sent(ended);
    expect(takeBack(gone)).toBe(gone);
  });

  test("a refused answer is on the screen again with the choice and why, before the one that was there", () => {
    const round = give(beginRound(items("a", "b"), NOW), picked("Left"), NOW);
    if (round.held === null) throw new Error("nothing held");
    const back = refuse(sent(round), round.held, "No room");
    expect(names(back)).toEqual(["a", "b"]);
    expect(back.drafts["t-a:e2:a"]).toMatchObject({ picked: ["Left"] });
    expect(back.refused).toEqual({ key: "t-a:e2:a", reason: "No room" });
  });
});

describe("what changes meanwhile", () => {
  test("a new question goes behind the last one, and one done does not come again", () => {
    const round = give(beginRound(items("a", "b"), NOW), picked("Left"), NOW);
    const next = follow(round, items("new", "a", "b"), NOBODY, NOW);
    expect(names(next)).toEqual(["b", "new"]);
    expect(placeIn(next)).toEqual({ at: 2, of: 3, done: 1 });
    expect(lineOf(next)).toBeNull();
    expect(next.held).toBe(round.held);
  });

  test("one answered elsewhere leaves without a word, unless it is the one on the screen", () => {
    const round = beginRound(items("a", "b", "c"), NOW);
    expect(lineOf(follow(round, items("a", "c"), NOBODY, NOW))).toBeNull();
    const next = follow(round, items("b", "c"), NOBODY, NOW);
    expect(names(next)).toEqual(["b", "c"]);
    expect(lineOf(next)).toBe("Answered elsewhere");
    expect(follow(round, round.left, NOBODY, NOW)).toBe(round);
  });

  test("an answer held for one that is gone by then still goes: the server says whether it counts", () => {
    const round = give(beginRound(items("a", "b"), NOW), picked("Left"), NOW);
    expect(follow(round, items("b"), NOBODY, NOW).held).toBe(round.held);
  });

  test("one that is written to stays, and says where the words go; empty again, it leaves", () => {
    const half = { ...EMPTY_DRAFT, typed: "Half an ans" };
    const begun = setDraft(beginRound(items("a", "b"), NOW), "t-a:e2:a", half);
    const others = items("b");
    const over = follow(begun, others, NOBODY, NOW);
    expect([names(over), over.over]).toEqual([["a", "b"], ["t-a:e2:a"]]);
    expect(lineOf(over)).toBe("No longer asked. Your text is being sent to its thread");
    expect(follow(over, others, NOBODY, NOW)).toBe(over);
    // It waits again: the list had been read anew.
    expect(follow(over, items("a", "b"), NOBODY, NOW).over).toEqual([]);
    const emptied = follow(setDraft(over, "t-a:e2:a", EMPTY_DRAFT), items("b"), NOBODY, NOW);
    expect([names(emptied), emptied.over]).toEqual([["b"], []]);
  });

  test("words for a question nobody asks any more, as a message in its thread", () => {
    const question = { ...asked("a").question, question: "Which one?\nLeft is quicker." };
    expect(asMessage(question, { ...EMPTY_DRAFT, picked: ["Left"], typed: " for now " })).toBe(
      "> Which one?\n> Left is quicker.\n\nLeft\nfor now",
    );
  });

  test("omp's question stays while its card sends the answer", () => {
    const round = beginRound(itemsOf([stopped], [asked("a")], unsorted, NOW).answer, NOW);
    expect(names(follow(round, items("a"), new Set(["omp:chat-b:7"]), NOW))).toEqual(["7", "a"]);
    expect(names(ompAnswered(round, "omp:chat-b:7", NOW))).toEqual(["a"]);
  });

  test("the end stays the end", () => {
    const ended = give(beginRound(items("a"), NOW), picked("Left"), NOW);
    expect(follow(ended, items("b"), NOBODY, NOW)).toBe(ended);
  });
});

describe("what the end says", () => {
  const tomorrow = new Date(2026, 11, 25, 9).getTime();
  test("how many were answered, a skip too, from how many chats, and what comes back", () => {
    let round = beginRound(items("a", "b", "c", "d"), NOW);
    round = give(round, picked("Left"), NOW);
    round = give(round, { kind: "answer", answer: { picked: [], skipped: true } }, NOW);
    round = give(round, { kind: "away", until: tomorrow }, NOW);
    round = give(round, { kind: "away", until: tomorrow }, NOW + 6 * 60_000);
    expect(endWords(round)).toEqual({
      cheer: true,
      paper: true,
      title: "All done",
      line: "2 questions from 1 chat, in 6 minutes",
      away: "2 come back tomorrow 9:00 AM",
    });
  });

  test("only put away: no cheer, and the first that comes back", () => {
    let round = beginRound(items("a", "b"), NOW);
    round = give(round, { kind: "away", until: tomorrow }, NOW);
    round = give(round, { kind: "away", until: new Date(2026, 11, 24, 20).getTime() }, NOW);
    expect(endWords(round)).toEqual({
      cheer: false,
      paper: false,
      title: "No more questions for now",
      line: null,
      away: "2 come back, the first at 8:00 PM",
    });
  });

  test("no paper falls where a plan was refused; an ordinary answer of the same words is none", () => {
    const end = (answer: string, labels: readonly string[]) => {
      const options = labels.map((label) => ({ label }));
      const question = { id: "a", question: "a?", options, multi: false };
      const list = itemsOf([], [asked("a", { question })], unsorted, NOW).answer;
      return endWords(give(beginRound(list, NOW), picked(answer), NOW));
    };
    const plan = ["Build it today", "Change it", "Don't build it"];
    expect(end("Don't build it", plan)).toMatchObject({ title: "All done", paper: false });
    expect(end("Build it today", plan).paper).toBe(true);
    expect(end("Don't build it", ["Don't build it", "Later"]).paper).toBe(true);
  });

  test("a quick one, and one of a single chat's questions", () => {
    const round = give(beginRound(items("a"), NOW), picked("Left"), NOW + 5_000);
    expect(endWords(round).line).toBe("1 question from 1 chat, in under a minute");
    expect(endWords(round, true).line).toBe("1 question, in under a minute");
  });
});

describe("the times to put a question away until", () => {
  test("in the afternoon", () => {
    expect(reminders(NOW).map(({ label, when }) => `${label}: ${when}`)).toEqual([
      "Tonight: 8:00 PM",
      "In a day: Tomorrow 3:30 PM",
      "Tomorrow morning: Tomorrow 9:00 AM",
      "In 3 days: Sun 3:30 PM",
      "In a week: Dec 31, 3:30 PM",
    ]);
  });

  test("from 19:00 on tonight is over", () => {
    const late = new Date(2026, 11, 24, 22, 10).getTime();
    expect(reminders(late)[0]).toEqual({
      label: "In 3 hours",
      when: "Tomorrow 1:10 AM",
      until: late + 3 * 3_600_000,
    });
  });

  test("the next 14 days, from tomorrow, at 09:00", () => {
    const days = reminderDays(NOW);
    expect(days).toHaveLength(14);
    expect(days[0]).toEqual({
      label: "Fri",
      when: "Dec 25",
      until: new Date(2026, 11, 25, 9).getTime(),
    });
    expect(days[13]?.when).toBe("Jan 7");
  });

  test("the line that offers to take it back says when it is back", () => {
    const away = (until: number) => {
      const { held } = give(beginRound(items("a"), NOW), { kind: "away", until }, NOW);
      return held === null ? "" : heldWords(held, NOW);
    };
    expect(away(new Date(2026, 11, 27, 9).getTime())).toBe("Asked again Sun 9:00 AM");
    expect(away(new Date(2027, 0, 3, 9).getTime())).toBe("Asked again Jan 3, 9:00 AM");
  });
});

test("a draft is an answer once something is picked or written", () => {
  expect(answerOf(EMPTY_DRAFT)).toBeNull();
  expect(answerOf({ ...EMPTY_DRAFT, typed: "  ", note: "why" })).toBeNull();
  expect(answerOf({ ...EMPTY_DRAFT, picked: ["Left"], note: " why " })).toEqual({
    picked: ["Left"],
    note: "why",
    skipped: false,
  });
  const round = setDraft(beginRound(items("a"), NOW), "t-a:e2:a", { ...EMPTY_DRAFT, typed: "x" });
  // Answered, its draft is gone with it.
  expect(give(round, picked("Left"), NOW).drafts).toEqual({});
});
