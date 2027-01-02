import type { WorkThreadEntry, WorkThreadId, WorkThreadQuote } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { askedText, foldOf, quotesByRow, referencesOf, rowWith, threadRows } from "./rows";

const chat = { kind: "chat", threadId: "chat-a", title: "A chat" };
const other = { kind: "chat", threadId: "chat-b", title: "Another chat" };
const person = { kind: "person" };
/** Entries `e1`, `e2`, …, posted in that order, each a minute after the one before. */
const thread = (...entries: Record<string, unknown>[]) =>
  entries.map((entry, at) => ({
    id: `e${at + 1}`,
    at: (at + 1) * 60_000,
    by: chat,
    ...entry,
  })) as unknown as WorkThreadEntry[];
const ask = (...ids: string[]) => ({
  type: "question",
  questions: ids.map((id) => ({ id, question: `${id}?`, options: [], multi: false })),
});
const sent = (ask: string, ...questionIds: string[]) => ({
  type: "sent",
  ask,
  questionIds,
  by: person,
});
const answer = (ask: string, questionId: string, picked = "Yes") => ({
  type: "answer",
  ask,
  questionId,
  answer: { picked: [picked], skipped: false },
  by: person,
});
const update = { type: "update", text: "What you need to know first." };
const message = { type: "message", text: "One moment.", by: person };
/** The same moment as the entry before it, give or take: `after` its question by so many seconds. */
const at = (minute: number, after: number) => ({ at: minute * 60_000 + after * 1_000 });
/** The rows once everything was read, each by its id; a fold by what it holds. */
const read = (entries: readonly WorkThreadEntry[], readTo = Number.MAX_SAFE_INTEGER) =>
  threadRows(entries, readTo)
    .rows.map((row) => (row.type === "earlier" ? `(${row.holds.join(" ")})` : row.id))
    .join(" ");

describe("the order", () => {
  test("is the one it was written in: what was written last is at the end, also under a question that waits", () => {
    expect(read(thread(update, ask("one"), message))).toBe("e1 e2 e3");
    expect(read(thread(ask("one"), update, message, ask("two"), update))).toBe("e1 e2 e3 e4 e5");
    // Written the moment the question came, your words are still under it.
    expect(read(thread(ask("one"), { ...message, ...at(1, 2) }))).toBe("e1 e2");
  });

  test("a text its chat posted together with its question stands before it", () => {
    const together = [ask("one"), { ...update, ...at(1, 1) }, { ...update, ...at(1, 4) }];
    expect(read(thread(...together))).toBe("e2 e3 e1");
    // Two questions of one go.
    const two = [ask("one"), { ...ask("two"), ...at(1, 1) }, { ...update, ...at(1, 2) }];
    expect(read(thread(...two))).toBe("e3 e1 e2");
  });

  test("the text of another chat, or one that came later, is not that question's", () => {
    expect(read(thread(ask("one"), { ...update, ...at(1, 1), by: other }))).toBe("e1 e2");
    expect(read(thread(ask("one"), { ...update, ...at(1, 6) }))).toBe("e1 e2");
  });

  test("what the head of the thread shows is no row, and what was linked in one go is one", () => {
    const link = (title: string) => ({ type: "link", link: { kind: "thread", id: title, title } });
    const entries = thread(
      message,
      { type: "kind", kind: "bug" },
      { type: "title", title: "A name" },
      { type: "tags", tags: ["ios"] },
      { type: "parent", parent: null },
      link("one"),
      link("two"),
      { ...link("three"), by: other },
    );
    expect(read(entries)).toBe("e1 e6 e8");
    const [, links] = threadRows(entries, 0).rows;
    expect(links?.type === "links" && links.links.length).toBe(2);
  });
});

describe("an answer", () => {
  const given = (...entries: Record<string, unknown>[]) => {
    const all = thread(...entries);
    const timeline = threadRows(all, 0);
    return { all, timeline, ids: timeline.rows.map(({ id }) => id).join(" ") };
  };

  test("stands in the question's card while nothing was written since", () => {
    const { timeline, ids } = given(ask("one"), answer("e1", "one"), sent("e1", "one"), update);
    expect(ids).toBe("e1 e4");
    expect(timeline.answeredBelow.size).toBe(0);
  });

  test("else where it was given, and the question leads there", () => {
    const { all, timeline, ids } = given(
      ask("one"),
      update,
      answer("e1", "one"),
      sent("e1", "one"),
      update,
    );
    expect(ids).toBe("e1 e2 e4 e5");
    expect(timeline.answeredBelow.get("e1")).toBe("e4");
    // What refers to the answer, or to the question, leads to the answer.
    expect(["e1", "e3", "e2"].map((id) => rowWith(timeline, all, id))).toEqual(["e4", "e4", "e2"]);
  });

  test("to some of an ask's questions leaves the others in its card", () => {
    const { timeline, ids } = given(ask("one", "two"), answer("e1", "two"), sent("e1", "two"));
    expect(ids).toBe("e1 e3");
    expect(timeline.answeredBelow.size).toBe(0);
    const row = timeline.rows[1];
    expect(row?.type === "answers" && [...row.answers.keys()]).toEqual(["two"]);
  });

  test("given anew stands twice, each as it was then", () => {
    const { timeline } = given(
      ask("one"),
      update,
      answer("e1", "one", "Yes"),
      sent("e1", "one"),
      update,
      answer("e1", "one", "No"),
      sent("e1", "one"),
    );
    const answers = timeline.rows.flatMap((row) =>
      row.type === "answers" ? [row.answers.get("one")?.picked[0]] : [],
    );
    expect(answers).toEqual(["Yes", "No"]);
  });
});

describe("updates one after the other", () => {
  test("the first and the newest stay, and those between are one line once they are read", () => {
    const entries = thread(message, update, update, update, update);
    expect(read(entries)).toBe("e1 e2 (e3 e4) e5");
    // e4 was not read yet, and one alone is no line.
    expect(read(entries, 3 * 60_000)).toBe("e1 e2 e3 e4 e5");
    expect(read(thread(message, update, update, update))).toBe("e1 e2 e3 e4");
  });

  test("your words end a stretch, and what closed it stays under the newest", () => {
    const done = { type: "state", state: "closed" };
    const step = { type: "progress", progress: { done: 1, total: 2 } };
    expect(read(thread(update, update, step, update, update, done, message, update, done))).toBe(
      "e1 (e2 e3 e4) e5 e6 e7 e8 e9",
    );
  });

  test("the newest of each chat stays", () => {
    const entries = thread(update, { ...update, by: other }, update, update, update);
    expect(read(entries)).toBe("e1 e2 (e3 e4) e5");
  });

  test("unfolded, they stand under their line", () => {
    const entries = thread(update, update, update, update);
    const { rows } = threadRows(entries, 1e9);
    const fold = foldOf(rows, "e3");
    expect(fold).toBe("earlier-e2");
    expect(foldOf(rows, "e4")).toBeUndefined();
    const open = threadRows(entries, 1e9, new Set([fold ?? ""])).rows.map(({ id }) => id);
    expect(open).toEqual(["e1", "earlier-e2", "e2", "e3", "e4"]);
  });
});

test("an ask in one line: its question, and how many more", () => {
  const line = (...ids: string[]) => askedText(thread(ask(...ids))[0] as never);
  expect([line("one"), line("one", "two", "three")]).toEqual([
    "asked “one?”.",
    "asked “one?” and 2 more.",
  ]);
});

test("what the chat referred to for answers that it recorded stands once under the row that shows them", () => {
  const entries = thread(
    message,
    ask("one", "two"),
    answer("e2", "one"),
    answer("e2", "two"),
    sent("e2", "one", "two"),
    update,
  );
  const timeline = threadRows(entries, 0);
  const said = { thread: "t2", entry: "e7", title: null, at: 9, words: "Yes to both." };
  const more = { chat: "chat-b", title: null, at: 10, words: "And soon." };
  const under = quotesByRow(
    entries,
    { e3: [said], e4: [{ ...said }, more], e6: [said] } as never,
    (entry) => rowWith(timeline, entries, entry),
  );
  expect([...under]).toEqual([
    ["e2", [said, more]],
    ["e6", [said]],
  ]);
});

test("a reply needs no reference to what stands right above it", () => {
  const here = "t1" as WorkThreadId;
  const to = (entry: string, thread = "t1") =>
    ({ thread, entry, title: null, at: 0, words: "x" }) as unknown as WorkThreadQuote;
  const entries = thread(
    message,
    message,
    update,
    message,
    { type: "state", state: "open" },
    update,
  );
  const { rows } = threadRows(entries, 0);
  const under = (row: number, ...quotes: WorkThreadQuote[]) =>
    referencesOf(quotes, here, rows, row, (id) => id).map(({ entry }) => entry);
  expect(under(2, to("e1"), to("e2"))).toEqual([]);
  expect(under(5, to("e4"), to("e1"))).toEqual(["e1"]);
  expect(under(5, to("e4", "t2"))).toEqual(["e4"]);
});
