import { describe, expect, test } from "bun:test";
import {
  WORK_THREAD_SHARES_MAX,
  WORK_THREAD_WENT_AHEAD,
} from "../../../packages/contracts/src/ports/A0/work-threads";
import * as box from "../../ui/src/chat/restored";
import * as card from "../../ui/src/panels/btw/QuestionCard";
import * as kept from "../../ui/src/panels/workbench/keptForms";
import * as clocks from "../../ui/src/panels/workbench/questionClocks";
import * as types from "../../ui/src/panels/workbench/questionTypes";
import * as round from "../../ui/src/panels/workbench/round";
import * as search from "../../ui/src/panels/workbench/search";
import * as shared from "../../ui/src/panels/workbench/shares";
import * as web from "../../ui/src/panels/workbench/threads";
import * as words from "../../ui/src/panels/workbench/words";
import * as qt from "../qml/threads.mjs";

// The desktop app's Workbench follows the web app's rules: each function of `qml/threads.mjs` gives what the web app's
// gives, on lists of threads of every kind, state, pin, parent and tag, and on timelines with asks.

/** A small seeded random: the same lists each run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const KINDS = ["new", "bug", "feature", "task", "question", "briefing"];
const TAGS = ["ios", "desktop", "qt", "workbench", "perf"];
const CHATS = ["chat-a", "chat-b", null];

/** A list of `count` threads as the server sends them, newest activity first. */
function list(seed: number, count: number) {
  const next = random(seed);
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
  const threads = Array.from({ length: count }, (_, at) => {
    const id = `t${seed}x${at}`;
    const thread: Record<string, unknown> = {
      id,
      title: pick([
        "Fix the scroll bar",
        "Pin threads",
        "iPhone keyboard jump",
        "Qt model menu",
        "Release notes",
      ]),
      kind: pick(KINDS),
      state: next() < 0.7 ? "open" : "closed",
      owner: pick(CHATS),
      createdAt: 1000 + at,
      createdBy: { kind: "person" },
      updatedAt: 100_000 - at * 10,
      progress: next() < 0.3 ? { done: 1, total: 3 } : null,
      unanswered: next() < 0.3 ? Math.floor(next() * 3) : 0,
      links: [],
      last:
        next() < 0.6
          ? {
              type: "update",
              text: pick(["works on the server", "needs a phone test", "Merged"]),
              at: 5,
            }
          : null,
      entries: 3,
    };
    if (next() < 0.4) thread.heardAt = 50 + Math.floor(next() * 50);
    if (next() < 0.4) thread.seenAt = 50 + Math.floor(next() * 50);
    if (next() < 0.25) thread.pinnedAt = Math.floor(next() * 1000);
    if (next() < 0.5) thread.tags = TAGS.filter(() => next() < 0.35);
    return thread;
  });
  // Sub-threads: some threads go under an earlier one.
  for (const [at, thread] of threads.entries())
    if (at > 2 && next() < 0.3) thread.parent = threads[Math.floor(next() * at)]?.id;
  return threads as never[];
}

const LISTS = [list(1, 0), list(2, 1), list(3, 7), list(4, 20), list(5, 40), list(6, 60)];
const QUERIES = [
  "",
  "scroll",
  "Pin",
  "kind:bug",
  "kind:bug kind:task phone",
  "tag:ios",
  "tag:ios tag:qt",
  "is:waiting",
  "is:waiting server",
  "KIND:Feature works",
  "is:new release",
  "  menu   qt  ",
];

/** What the web's page knows of Workbench, with these threads and who shares them. */
const state = (threads: unknown, shares: unknown = {}) =>
  ({ list: threads === null ? null : { threads }, missing: false, shares }) as never;

describe("Workbench's list as the web app's", () => {
  test("each tab's order, its rows under their parents, the tab's name and the sub-thread counts", () => {
    for (const threads of LISTS)
      for (const filter of ["Open", "Closed"] as const) {
        expect(qt.filtered(threads, filter)).toEqual(web.filtered(threads, filter));
        expect(qt.nested(qt.filtered(threads, filter))).toEqual(
          web.nested(web.filtered(threads, filter)),
        );
        expect(qt.tabName(filter, threads)).toBe(web.tabName(filter, threads));
      }
    for (const threads of LISTS)
      for (const thread of threads as { id: string }[])
        expect(qt.subsOf(threads, thread.id)).toEqual(web.subsOf(threads, thread.id));
  });

  test("the thread the dashboard shows by itself stays while the list has it", () => {
    for (const threads of LISTS) {
      const groups = qt.byChat(qt.filtered(threads, "Open"));
      const last = groups.at(-1)?.threads.at(-1)?.id;
      for (const shown of [last, "gone", ""])
        expect(qt.stillFirst(shown ?? "", groups)).toBe(
          web.stillFirst((shown || null) as never, groups) ?? "",
        );
    }
  });

  test("what waits on you, what is new, how it lights up", () => {
    for (const threads of LISTS) {
      for (const thread of threads) {
        expect(qt.waitsOnYou(thread)).toBe(web.waitsOnYou(thread));
        expect(qt.isNew(thread)).toBe(web.isNew(thread));
        expect(qt.isOpen(thread)).toBe(web.isOpen(thread));
      }
      for (const here of ["chat-a", "chat-b", null])
        expect(qt.newIn(here, threads, {})).toBe(web.newIn(here, state(threads)));
    }
    expect(qt.newIn("chat-a", null, {})).toBe(web.newIn("chat-a", state(null)));
    for (const waiting of [true, false])
      for (const fresh of [true, false])
        expect(qt.litOf(waiting, fresh)).toBe(web.litOf(waiting, fresh));
  });

  test("how long ago, and the day and time", () => {
    const now = new Date(2026, 11, 3, 14, 30).getTime();
    for (const ago of [
      0,
      30_000,
      60_000,
      59 * 60_000,
      60 * 60_000,
      23 * 3600_000,
      24 * 3600_000,
      6 * 86_400_000,
      7 * 86_400_000,
      400 * 86_400_000,
    ])
      expect(qt.sinceText(now - ago, now)).toBe(web.sinceText(now - ago, now));
    const when = new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    for (const at of [
      new Date(2026, 0, 1, 0, 5),
      new Date(2026, 10, 3, 9, 5),
      new Date(2026, 11, 31, 12, 0),
      new Date(2026, 5, 15, 23, 59),
    ])
      expect(qt.whenText(at.getTime())).toBe(when.format(at));
  });

  test("when a thread's work is there, in the web's words", () => {
    /** A moment where the test runs. */
    const at = (day: number, hour: number, minute = 0): number =>
      new Date(2026, 11, day, hour, minute).getTime();
    const now = at(24, 11);
    const thread = { id: "one", state: "open", unanswered: 0 };
    const said = (eta: { at: number; was?: number }, of = thread) =>
      qt.dueOf(of, { one: eta }, now);
    expect(said({ at: at(24, 12, 30) })).toEqual({ text: "by 12:30 PM", late: false });
    expect(said({ at: at(25, 9) })?.text).toBe("by tomorrow 9:00 AM");
    expect(said({ at: at(26, 20) })?.text).toBe("by Sat 8:00 PM");
    expect(said({ at: at(31, 9) })?.text).toBe("by Dec 31");
    expect(said({ at: at(24, 14), was: at(24, 12, 30) })?.text).toBe("by 2:00 PM, was 12:30 PM");
    expect(said({ at: at(26, 20), was: at(24, 12, 30) })?.text).toBe(
      "by Sat 8:00 PM, was 12:30 PM",
    );
    expect(said({ at: at(26, 20), was: at(26, 9) })?.text).toBe("by Sat 8:00 PM, was 9:00 AM");
    expect(said({ at: at(24, 10, 30) })).toEqual({ text: "due 10:30 AM", late: true });
    expect(said({ at: at(23, 20) })?.text).toBe("due yesterday 8:00 PM");
    // Not while it waits on the reader, once closed, or without a time.
    expect(said({ at: at(24, 12, 30) }, { ...thread, unanswered: 1 })).toBeNull();
    expect(said({ at: at(24, 12, 30) }, { ...thread, state: "closed" })).toBeNull();
    expect(qt.dueOf(thread, {}, now)).toBeNull();
  });

  test("a message's thread, and what stays in the box once sent", () => {
    const long = "word ".repeat(30);
    for (const message of [
      "",
      "   ",
      "Fix the scroll bar",
      "  Fix the scroll bar  \nIt jumps on the iPhone",
      "[Image #1, 800x600]",
      "See [Image #1, 800x600] this",
      "[Image #1]\nThe chip is cut off",
      long,
      `${"a".repeat(100)} b`,
      "x".repeat(81),
      "\n\n  second   line  words\n",
    ])
      expect(qt.threadFromMessage(message)).toEqual(web.threadFromMessage(message));
    for (const [now, sent] of [
      ["hello", "hello"],
      ["hello there", "hello"],
      ["hello\n  there", "hello"],
      ["changed", "hello"],
      ["", "hello"],
    ] as const)
      expect(qt.afterSend(now, sent)).toBe(box.afterSend(now, sent));
  });
});

describe("what a question needs of you, as the web app has it", () => {
  test("the types' names and lines, and what a row says and counts of them", () => {
    expect(qt.QUESTION_TYPES).toEqual(types.QUESTION_TYPES as never);
    const read = { one: { "a/1": "decide", "a/2": "do" }, two: { "b/1": "do" } } as const;
    for (const id of ["one", "two", "three"])
      for (const unanswered of [0, 1, 2, 3])
        for (const known of [null, read]) {
          const thread = { id, unanswered, state: "open" };
          const waits = types.waitsFor(thread as never, known);
          expect(qt.waitsFor(thread, known)).toEqual(waits);
          expect(qt.toAnswer(thread, known)).toBe(waits.answer > 0);
          expect(qt.toAnswer({ ...thread, state: "closed" }, known)).toBe(false);
          // On their way: none is counted.
          expect(qt.toAnswer(thread, undefined)).toBe(false);
          expect(qt.answerWords(waits.answer)).toBe(types.answerWords(waits.answer));
          expect(qt.toDoWords(waits.toDo)).toBe(types.toDoWords(waits.toDo));
        }
    for (const question of ["1", "2", "3"]) {
      const place = { thread: "one", ask: "a", question };
      expect(qt.typeOf(read, place)).toBe(types.typeOf(read, place));
    }
  });

  test("the dashboard's groups, each in the server's order", () => {
    const asked = (thread: string, id: string) => ({
      thread,
      title: thread,
      chat: null,
      chatTitle: null,
      ask: "a",
      askedAt: 0,
      question: { id, question: id, options: [], multi: false },
    });
    const questions = [asked("two", "1"), asked("one", "1"), asked("one", "2"), asked("one", "3")];
    const read = {
      two: { "a/1": "do" },
      one: { "a/1": "decide", "a/2": "do", "a/3": "decide" },
    } as const;
    const { answer, toDo } = round.itemsOf(
      [],
      questions as never,
      ({ thread, ask, question }) => types.typeOf(read, { thread, ask, question: question.id }),
      0,
    );
    expect(
      qt.waitingGroups(questions, read, {}).map(({ type, questions }) => [type, questions]),
    ).toEqual([
      ["decide", answer.map((item) => (item as { asked: unknown }).asked)],
      ["do", toDo.map((item) => item.asked)],
    ] as never);
    // One that goes ahead by itself comes after those that wait for the person.
    const running = { one: { "a/1": { at: 1, pick: "Yes", undo: "Say so." } } };
    const later = round.itemsOf(
      [],
      questions as never,
      ({ thread, ask, question }) => types.typeOf(read, { thread, ask, question: question.id }),
      0,
      (place) => qt.clockOf(running, place),
    );
    expect(qt.waitingGroups(questions, read, running)[0]?.questions).toEqual(
      later.answer.map((item) => (item as { asked: unknown }).asked) as never,
    );
    expect(
      later.answer.map(
        (item) => (item as { asked: { question: { id: string } } }).asked.question.id,
      ),
    ).toEqual(["3", "1"]);
    expect(qt.isMissing(questions, read)).toBe(false);
    expect(qt.isMissing(questions, { ...read, three: { "c/1": "tell" } })).toBe(true);
  });
});

test("a question that goes ahead by itself says when and with what, as the web's", () => {
  const now = new Date(2026, 11, 26, 9, 0).getTime();
  for (const hours of [-1, 0, 1, 5, 14, 24, 30, 72, 24 * 8]) {
    const clock = { at: now + hours * 3_600_000, pick: "Yes", undo: "Say so." };
    expect(qt.aheadAt(clock, now)).toBe(clocks.aheadAt(clock, now));
    expect(qt.clockWords(clock, now)).toBe(clocks.clockWords(clock, now));
  }
});

describe("a thread chats share, as the web app's", () => {
  /** Every third thread of a list is shared with one chat more, every ninth with two. */
  const sharesOf = (threads: readonly { id: string }[]) =>
    Object.fromEntries(
      threads
        .filter((_, at) => at % 3 === 0)
        .map(({ id }, at) => [id, { with: at % 3 === 0 ? ["chat-b", "chat-c"] : ["chat-c"] }]),
    );

  test("stands in the Workbench of each of its chats, counts there, and names the others", () => {
    for (const threads of LISTS) {
      const shares = sharesOf(threads);
      for (const here of ["chat-a", "chat-b", "chat-c", null]) {
        for (const thread of threads) {
          expect(qt.isOf(thread, here, shares)).toBe(shared.isOf(thread, here, shares as never));
          expect(qt.sharedWith(thread, shares, here)).toEqual(
            shared.sharedWith(thread, shares as never, here) as string[],
          );
        }
        expect(qt.newIn(here, threads, shares)).toBe(web.newIn(here, state(threads, shares)));
        expect(qt.workbenchWaiting(here, 0, threads, shares, null)).toBe(
          web.waitsIn(
            here,
            state(threads, shares),
            (thread) => types.waitsFor(thread, null).answer > 0 && web.waitsOnYou(thread),
          ),
        );
      }
    }
    expect(qt.SHARES_MAX).toBe(WORK_THREAD_SHARES_MAX);
  });

  test("how many questions of a chat, or of every chat, wait, of each type", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const threads = list(seed, 30);
      const read = Object.fromEntries(
        threads.map((thread, at) => [
          thread.id,
          { "a/1": (["decide", "tell", "do"] as const)[at % 3], "a/2": "tell" },
        ]),
      );
      const shares = { [`t${seed}x1`]: { with: ["chat-b"] } };
      for (const here of ["chat-a", "chat-b", null])
        for (const known of [read, null])
          expect(qt.questionsIn(here, threads, shares, known)).toEqual(
            web.asksIn(here, state(threads, shares), known as never),
          );
    }
  });

  test("the names, who is This chat, and the chats to pick from", () => {
    const list = {
      chats: [
        { threadId: "chat-b", title: "Research" },
        { threadId: "chat-a", title: "omp app" },
        { threadId: "chat-c", title: "Mail" },
        { threadId: "chat-d", title: null },
      ],
    };
    for (const chat of ["chat-a", "chat-d", "gone"])
      for (const known of [list, {}, null])
        expect(qt.chatName(known, chat)).toBe(shared.chatName(known as never, chat));
    for (const names of [["Research"], ["omp app", "Research"], ["omp app", "Research", "Mail"]])
      expect(qt.withWords(names)).toBe(shared.withWords(names));
    for (const others of [[], ["chat-b"]])
      expect(qt.hereOf("chat-a", others, "chat-b")).toBe(
        shared.hereOf("chat-a" as never, others as never, "chat-b" as never) as string,
      );
    const newest = [
      { id: "chat-n", name: "Plan the trip" },
      { id: "chat-a", name: "omp app" },
    ];
    for (const without of [[], ["chat-a"], ["chat-b", "chat-n"]])
      expect(qt.chatsToShare(newest, list, without)).toEqual(
        shared.chatsToShare(newest as never, list as never, without as never) as never,
      );
    expect(qt.chatsToShare([], null, [])).toEqual([]);
  });
});

describe("the thread a message opens", () => {
  test("is named by its first words, else by what came with it", () => {
    const file = (name: string) => ({ name, size: "2 KB" });
    expect(qt.threadOpened("Look here\nplease", [file("a.pdf")], 1)).toEqual({
      title: "Look here",
      text: "Look here\nplease",
    });
    expect(qt.threadOpened("", [file("a.pdf")], 2)).toEqual({ title: "a.pdf", text: "" });
    expect(qt.threadOpened(" ", [file("a.pdf"), file("b.pdf")], 0).title).toBe("2 files");
    expect(qt.threadOpened("[Image #1]", [], 1)).toEqual({ title: "An image", text: "[Image #1]" });
    expect(qt.threadOpened("[Image #1] [Image #2]", [], 2).title).toBe("2 images");
    const long = qt.threadOpened("", [file(`${"word ".repeat(30)}.pdf`)], 0).title;
    expect(long.length).toBeLessThanOrEqual(qt.MESSAGE_TITLE_MAX);
    expect(long).toEndWith("…");
  });
});

describe("Workbench's search as the web app's", () => {
  test("the query's words and filters, and the threads it finds", () => {
    for (const text of QUERIES) {
      const query = qt.parseQuery(text);
      expect(query).toEqual(search.parseQuery(text));
      expect(qt.emptyQuery(query)).toBe(search.emptyQuery(search.parseQuery(text)));
      for (const threads of LISTS)
        for (const thread of threads) {
          expect(qt.matchesQuery(thread, query, null)).toBe(
            search.matchesQuery(thread, search.parseQuery(text), null),
          );
          const found = new Set([(thread as { id: string }).id]);
          expect(qt.matchesQuery(thread, query, found)).toBe(
            search.matchesQuery(thread, search.parseQuery(text), found),
          );
          expect(qt.matchesQuery(thread, query, new Set())).toBe(
            search.matchesQuery(thread, search.parseQuery(text), new Set()),
          );
        }
    }
  });

  test("the Filter menu's words", () => {
    for (const text of QUERIES)
      for (const token of ["kind:bug", "tag:ios", "is:waiting", "KIND:BUG"]) {
        expect(qt.toggleFilter(text, token)).toBe(search.toggleFilter(text, token));
        expect(qt.hasFilter(text, token)).toBe(search.hasFilter(text, token));
      }
  });
});

describe("Workbench's words as the web app's", () => {
  test("kinds, states, titles, authors and tags", () => {
    expect(qt.KINDS).toEqual(words.KINDS);
    expect(qt.STATE_LABELS).toEqual(words.STATE_LABELS);
    expect(qt.SORTED_KINDS).toEqual(words.SORTED_KINDS);
    for (const kind of KINDS) expect(qt.kindLabel(kind)).toBe(words.kindLabel(kind as never));
    for (const threads of LISTS) {
      expect(qt.tagsInUse(threads)).toEqual(words.tagsInUse(threads));
      for (const id of ["t4x3", "t5x10", "nope", null, undefined])
        expect(qt.titleOf(threads, id)).toBe(words.titleOf(threads, id as never));
    }
    const authors = [
      { kind: "person" },
      { kind: "app" },
      { kind: "chat", threadId: "chat-a", title: "hello" },
      { kind: "chat", threadId: "chat-b", title: "Other chat" },
      { kind: "chat", threadId: "chat-b" },
    ];
    for (const author of authors)
      for (const owner of ["chat-a", null])
        expect(qt.authorName(author, owner)).toBe(
          words.authorName(author as never, owner as never),
        );
  });

  test("each ask's answers and what was sent, read from the timeline", () => {
    const entries = [
      { id: "e1", type: "created" },
      { id: "e2", type: "question", questions: [{ id: "a" }, { id: "b" }] },
      {
        id: "e3",
        type: "answer",
        ask: "e2",
        questionId: "a",
        answer: { picked: ["Red"], skipped: false },
      },
      {
        id: "e4",
        type: "answer",
        ask: "e2",
        questionId: "a",
        answer: { picked: ["Blue"], skipped: false },
      },
      { id: "e5", type: "sent", ask: "e2", questionIds: ["a"] },
      { id: "e6", type: "question", questions: [{ id: "c" }] },
      {
        id: "e7",
        type: "answer",
        ask: "gone",
        questionId: "x",
        answer: { picked: [], skipped: true },
      },
      {
        id: "e8",
        type: "answer",
        ask: "e6",
        questionId: "c",
        answer: { picked: [], typed: "yes", skipped: false },
      },
    ];
    const plain = (asks: Map<string, { answers: Map<string, unknown>; sent: Set<string> }>) =>
      [...asks.entries()].map(([id, ask]) => [id, [...ask.answers.entries()], [...ask.sent]]);
    expect(plain(qt.asksIn(entries))).toEqual(plain(words.asksIn(entries as never)));
  });

  // The web's `words.test.ts`, on the same threads.
  describe("read in the order it makes sense in", () => {
    const chat = { kind: "chat", threadId: "chat-a", title: "A chat" };
    const person = { kind: "person" };
    /** Entries `e1`, `e2`, …, posted in that order, each a minute after the one before. */
    const thread = (...entries: Record<string, unknown>[]) =>
      entries.map((entry, at) => ({
        id: `e${at + 1}`,
        at: (at + 1) * 60_000,
        by: chat,
        type: "update",
        ...entry,
      }));
    const ask = (...ids: string[]) => ({ type: "question", questions: ids.map((id) => ({ id })) });
    const sent = (of: string, ...questionIds: string[]) => ({
      type: "sent",
      ask: of,
      questionIds,
      by: person,
    });
    const update = { text: "What you need to know first." };
    const message = { type: "message", by: person };
    const read = (entries: ReturnType<typeof thread>) =>
      qt
        .readingOrder(entries)
        .map((entry: { id: string }) => entry.id)
        .join(" ");
    const opens = (entries: ReturnType<typeof thread>, seenMinute: number) =>
      qt.opensAt(qt.readingOrder(entries), qt.asksIn(entries), seenMinute * 60_000)?.id;

    const soon = (seconds: number) => ({ at: 60_000 + seconds * 1_000 });

    test("as it was written: what was written last is at the end, also under a question that waits", () => {
      expect(read(thread(ask("one"), update, message, ask("two"), update))).toBe("e1 e2 e3 e4 e5");
      expect(read(thread(ask("one"), { ...message, ...soon(2) }))).toBe("e1 e2");
    });

    test("a text its chat posted together with its question stands before it, answered or not", () => {
      const together = [ask("one"), { ...update, ...soon(1) }, { ...update, ...soon(4) }];
      const answer = { type: "answer", ask: "e1", questionId: "one", by: person };
      expect(read(thread(...together))).toBe("e2 e3 e1");
      expect(read(thread(...together, answer, sent("e1", "one"), update))).toBe("e2 e3 e1 e6");
      const two = [
        { ...ask("two"), ...soon(1) },
        { type: "tags", ...soon(1) },
      ];
      expect(read(thread(ask("one"), ...two, { ...update, ...soon(2) }))).toBe("e4 e1 e2 e3");
      const other = { kind: "chat", threadId: "chat-b", title: "Another chat" };
      expect(read(thread(ask("one"), { ...update, ...soon(1), by: other }))).toBe("e1 e2");
      expect(read(thread(ask("one"), { ...update, ...soon(6) }))).toBe("e1 e2");
    });

    test("what it still asks: the questions without an answer, and the asks that hold them", () => {
      const waits = (entries: ReturnType<typeof thread>) =>
        qt.waitingIn(qt.readingOrder(entries), qt.asksIn(entries));
      const entries = thread(ask("one", "two", "three"), ask("four"), sent("e1", "two"));
      expect(waits(entries)).toEqual({ asks: ["e1", "e2"], questions: 3 });
      expect(waits(thread(ask("one"), sent("e1", "one"), message))).toEqual({
        asks: [],
        questions: 0,
      });
      expect([qt.questionsWait(1), qt.questionsWait(3)]).toEqual([
        "1 question waits for you",
        "3 questions wait for you",
      ]);
    });

    test("it opens at the first words not read, else at the question that waits, else at its end", () => {
      const entries = thread(update, message, ask("one"), { type: "tags" }, update);
      expect(opens(entries, 1)).toBe("e3");
      expect(opens(entries, 0)).toBe("e1");
      expect(opens(entries, 5)).toBe("e3");
      expect(opens(thread(ask("one"), update, sent("e1", "one"), ask("two", "three")), 4)).toBe(
        "e4",
      );
      // They wrote since: at its end, once nothing in it is new.
      expect(opens(thread(update, ask("one"), message, update), 4)).toBeUndefined();
      expect(opens(thread(update, ask("one"), message, update), 3)).toBe("e4");
      expect(opens(thread(ask("one"), update, sent("e1", "one"), update), 0)).toBeUndefined();
    });

    test("it opens where it was left, unless there are new words or that entry is gone", () => {
      const entries = qt.readingOrder(thread(update, message, update));
      const left = { entry: "e2", under: -40 };
      for (const [seenAt, place] of [
        [5 * 60_000, left],
        [5 * 60_000, undefined],
        [5 * 60_000, { entry: "gone", under: 0 }],
        [0, left],
      ] as const)
        expect(qt.opensWhereLeft(entries, seenAt, place)).toBe(
          words.opensWhereLeft(entries as never, seenAt, place),
        );
      qt.leave("t", left);
      expect(qt.leftAt("t")).toEqual(left);
      qt.leave("t", null);
      expect(qt.leftAt("t")).toBeUndefined();
    });
  });
});

describe("a thread's question card as the web app's", () => {
  const questions = [
    {
      id: "a",
      question: "Which colour?",
      options: [{ label: "Red" }, { label: "Blue" }],
      multi: false,
    },
    {
      id: "b",
      question: "Which sizes?",
      options: [{ label: "S" }, { label: "M" }],
      multi: true,
      recommended: 1,
    },
    { id: "c", question: "Anything else?", options: [], multi: false },
    { id: "d", question: "Order?", options: [{ label: "First" }], multi: false, recommended: 4 },
  ];
  const held = [
    null,
    { picked: ["Red"], skipped: false },
    { picked: ["S"], typed: "XL", note: "big", skipped: false },
    { picked: ["S"], skipped: true },
    { picked: [], note: "later", skipped: true },
  ];

  test("where an answer starts, whether it is decided, and Other…", () => {
    for (const question of questions)
      for (const answer of held) {
        const record = {
          ...question,
          toolCallId: "e1",
          questionId: question.id,
          askedAt: 1,
          answer: null,
        };
        const draft = qt.draftOf(question, answer);
        expect(draft).toEqual(
          card.draftOf(
            record as never,
            answer === null ? null : ({ ...answer, answeredAt: 1 } as never),
          ),
        );
        expect(qt.decided(draft)).toBe(card.decided(draft));
      }
    for (const label of ["Other", "other…", "Other:", " OTHER. ", "Others", "Another"])
      expect(qt.isOtherLabel(label)).toBe(kept.isOtherLabel(label));
  });

  test("what Send sends", () => {
    expect(qt.answerOf({ picked: ["Red"], typed: "  ", note: " why ", skipped: false })).toEqual({
      picked: ["Red"],
      note: "why",
      skipped: false,
    });
    expect(qt.answerOf({ picked: [], typed: " green ", note: undefined, skipped: false })).toEqual({
      picked: [],
      typed: "green",
      skipped: false,
    });
    expect(qt.answerOf({ picked: ["S"], typed: "XL", note: "n", skipped: true })).toEqual({
      picked: [],
      skipped: true,
    });
  });

  test("an answered card's heading and lines", () => {
    const answers = new Map<string, unknown>([
      ["a", { picked: ["Red"], typed: "and blue", note: "why", skipped: false }],
      ["b", { picked: [], skipped: true }],
      ["c", { picked: ["Yes"], note: "Answered in the chat", skipped: false }],
    ]);
    expect(qt.answeredCard(questions.slice(0, 3), answers)).toEqual({
      heading: "Answered (in the chat)",
      lines: [
        { question: "Which colour?", said: "Red; and blue", note: "why", ahead: false },
        { question: "Which sizes?", said: "Skipped", note: null, ahead: false },
        { question: "Anything else?", said: "Yes", note: null, ahead: false },
      ],
    });
    const withdrawn = new Map([
      ["a", { picked: [], note: "Withdrawn by the chat: moot now", skipped: true }],
    ]);
    expect(qt.answeredCard(questions.slice(0, 1), withdrawn)).toEqual({
      heading: "Withdrawn",
      lines: [{ question: "Which colour?", said: "Withdrawn", note: "moot now", ahead: false }],
    });
    const note = `${WORK_THREAD_WENT_AHEAD} Say so.`;
    const ahead = { picked: ["Red"], note, skipped: false };
    expect(clocks.wentAhead(ahead)).toBe(true);
    expect(qt.answeredCard(questions.slice(0, 1), new Map([["a", ahead]]))).toEqual({
      heading: "Went ahead",
      lines: [{ question: "Which colour?", said: "Red", note, ahead: true }],
    });
    const both = new Map<string, unknown>([
      ["a", ahead],
      ["b", { picked: ["S"], skipped: false }],
    ]);
    expect(qt.answeredCard(questions.slice(0, 2), both).heading).toBe("Answered");
  });
});

describe("thread ids in texts (as the iPhone's linkThreadIds and the web's Markdown)", () => {
  const known = { mx7y5amsdbdvu2: true, mx772rugka1b7v: true };

  test("a known thread's id, bare or in code, becomes a link to it, which opens that thread", () => {
    expect(qt.linkThreadIds("Fixed (thread mx7y5amsdbdvu2).", known)).toBe(
      "Fixed (thread [mx7y5amsdbdvu2](omp-thread:mx7y5amsdbdvu2)).",
    );
    expect(qt.linkThreadIds("mx772rugka1b7v first", known)).toBe(
      "[mx772rugka1b7v](omp-thread:mx772rugka1b7v) first",
    );
    expect(qt.linkThreadIds("See `mx772rugka1b7v`.", known)).toBe(
      "See [`mx772rugka1b7v`](omp-thread:mx772rugka1b7v).",
    );
    expect(qt.threadOfLink("omp-thread:mx772rugka1b7v")).toBe("mx772rugka1b7v");
    expect(qt.threadOfLink("https://example.com/")).toBe("");
  });

  test("unknown ids, parts of words, code with more in it, links and code blocks stay as written", () => {
    for (const text of [
      "an unknown id mx0000000000aa",
      "xmx7y5amsdbdvu2 and mx7y5amsdbdvu2z",
      "`mx772rugka1b7v and more`",
      "[about mx7y5amsdbdvu2](https://example.com/)",
      "```\nthread mx7y5amsdbdvu2\n```",
    ]) {
      expect(qt.linkThreadIds(text, known)).toBe(text);
    }
    expect(qt.linkThreadIds("thread mx7y5amsdbdvu2", null)).toBe("thread mx7y5amsdbdvu2");
    expect(qt.linkThreadIds("```\nx\n```\nthen mx7y5amsdbdvu2", known)).toBe(
      "```\nx\n```\nthen [mx7y5amsdbdvu2](omp-thread:mx7y5amsdbdvu2)",
    );
  });

  test("the known ids are the session's string of them; a thread link reads as its title", () => {
    expect(qt.knownIds("mxa mxb")).toEqual({ mxa: true, mxb: true });
    expect(qt.knownIds("")).toBeNull();
    expect(qt.linkText({ kind: "thread", id: "mx7y5amsdbdvu2", title: "Gap check" })).toBe(
      "Gap check",
    );
    expect(qt.linkText({ kind: "thread", id: "mx7y5amsdbdvu2" })).toBe("Open the thread");
  });

  test("threads closed long ago, named by id alone in the start list, are counted on their chat's Closed tab", () => {
    const list = {
      threads: [{ id: "mx7y5amsdbdvu2", owner: "a", state: "open" }],
      left: [
        { owner: "a", ids: ["mxoldone0001", "mxoldtwo0002"] },
        { owner: "b", ids: ["mxoldthree003"] },
      ],
    };
    expect(qt.tabName("Closed", list.threads, qt.leftOf(list, "a"))).toBe("Closed 2");
    expect(qt.tabName("Open", list.threads, qt.leftOf(list, "a"))).toBe("Open 1");
    expect(qt.leftOf(list)).toBe(3);
    expect(qt.leftOf(null, "a")).toBe(0);
  });
});

test("every chat's threads stand under their chat, a chat where its first thread is", () => {
  const thread = (id: string, owner: string | null) => ({ id, owner });
  const [a, b, c, d] = [thread("1", "x"), thread("2", null), thread("3", "x"), thread("4", "y")];
  expect(qt.byChat([a, b, c, d])).toEqual([
    { owner: "x", threads: [a, c] },
    { owner: null, threads: [b] },
    { owner: "y", threads: [d] },
  ]);
  expect(qt.byChat([])).toEqual([]);
});

describe("what Workbench keeps as JSON, read back on the desktop as on the web", () => {
  const good = { picked: ["A"], typed: undefined, note: "why", skipped: false };
  const strange = [
    undefined,
    null,
    "text",
    7,
    [],
    {},
    { q1: good },
    { q1: good, q2: null, q3: { picked: "A" } },
  ];
  const odd = [
    { q1: { ...good, skipped: "no" } },
    { q1: { ...good, picked: [1] } },
    { q1: { ...good, typed: 3 } },
    { q1: { ...good, note: null }, q2: good },
  ];

  test("a card's answers: only the well-formed ones, by their question", () => {
    for (const value of [...strange, ...odd])
      expect(qt.keptAnswers(value)).toEqual(kept.keptDrafts(value) ?? kept.NO_DRAFTS);
  });

  test("once some are sent, the other questions' answers stay", () => {
    const draft = { picked: ["a"], note: null, skipped: false };
    const drafts = { one: draft, two: draft };
    for (const sent of [[], ["one"], ["one", "two"], ["gone"]])
      expect(qt.withoutAnswers(drafts, sent)).toEqual(kept.withoutAnswers(drafts as never, sent));
  });
  test("the New thread form, or an empty one", () => {
    const form = { title: "A bug", kind: "bug", text: "It breaks" };
    for (const value of [
      ...strange,
      form,
      { ...form, kind: "new" },
      { ...form, kind: "briefing" },
      { ...form, text: 1 },
    ])
      expect(qt.keptForm(value)).toEqual(kept.keptForm(value) ?? kept.EMPTY_FORM);
  });
});
