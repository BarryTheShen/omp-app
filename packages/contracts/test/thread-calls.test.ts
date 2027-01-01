import { expect, test } from "bun:test";
import { threadCallWords } from "../src/index";

const BACKUP = "my4pqfsty6onxk";
const DISK = "mxzsudp052a1io";
const NAMES = new Map<string, string | null>([
  [BACKUP, "The backup"],
  [DISK, "The disk is almost full"],
  ["myold11aaaaaaa", null],
]);
const row = (tool: string, args: unknown, names: typeof NAMES | null = NAMES): string => {
  const call = threadCallWords(tool, args, names);
  return call === null ? "none" : `${call.thread ?? "-"} | ${call.says}`;
};

test("a call to a thread's tool says the thread's name, then what it says there, as one plain line", () => {
  const text =
    "**Copied.**\n\n- The check of `mxzsudp052a1io` [runs](https://example.com) now\n- 3 left";
  expect(row("thread_update", { id: BACKUP, text })).toBe(
    "The backup | Copied. The check of The disk is almost full runs now 3 left",
  );
  const questions = [
    { question: "Which disk *first*?" },
    { question: "When?" },
    { question: "Why?" },
  ];
  expect(row("thread_ask", { id: DISK, questions: questions.slice(0, 1) })).toBe(
    "The disk is almost full | Which disk first?",
  );
  expect(row("thread_ask", { id: DISK, questions })).toBe(
    "The disk is almost full | Which disk first? (and 2 more)",
  );
  expect(row("thread_resolve", { id: DISK, text: "the old one" })).toBe(
    "The disk is almost full | the old one",
  );
  expect(row("thread_resolve", { id: DISK, text: "it is gone", withdraw: true })).toBe(
    "The disk is almost full | withdrawn: it is gone",
  );
  expect(row("thread_open", { title: "A new disk", kind: "task", text: "For [BACKUP]" })).toBe(
    "A new disk | For [BACKUP]",
  );
});

test("a call without words says what it changes", () => {
  const update = (args: object): string => row("thread_update", { id: BACKUP, ...args });
  expect(update({ progress: { done: 2, total: 5 } })).toBe("The backup | 2 of 5 steps completed");
  // Its numbers still arriving.
  expect(update({ progress: { done: 2 } })).toBe("The backup | ");
  expect(update({ kind: "bug", title: "The backup stops" })).toBe(
    "The backup | renamed to The backup stops",
  );
  expect(update({ kind: "bug", title: "The backup" })).toBe("The backup | renamed");
  expect(update({ eta: "+2h" })).toBe("The backup | ready: +2h");
  expect(update({ eta: "none" })).toBe("The backup | expected time removed");
  expect(update({ tags: ["ios", "disk"] })).toBe("The backup | tags: ios, disk");
  expect(update({ kind: "bug" })).toBe("The backup | kind: bug");
  expect(row("thread_state", { id: BACKUP, state: "closed" })).toBe("The backup | closed");
  expect(row("thread_state", { id: BACKUP, state: "open" })).toBe("The backup | reopened");
  expect(row("thread_link", { id: BACKUP, kind: "thread", thread: DISK })).toBe(
    "The backup | The disk is almost full",
  );
  expect(row("thread_link", { id: BACKUP, kind: "commit", sha: "1a2b3c" })).toBe(
    "The backup | 1a2b3c",
  );
  const pieces = [{ title: "Order it" }, { title: "Build it in" }];
  expect(row("thread_split", { id: DISK, pieces })).toBe(
    "The disk is almost full | Order it, Build it in",
  );
});

test("reading: one thread, or which of them", () => {
  expect(row("thread_read", { id: BACKUP })).toBe("The backup | ");
  expect(row("thread_read", {})).toBe("- | all threads");
  expect(row("thread_read", { state: "open" })).toBe("- | open threads");
});

test("an id whose name is not known stays, and what is no call of a thread's tool has no words here", () => {
  expect(row("thread_state", { id: "myold11aaaaaaa", state: "closed" })).toBe(
    "myold11aaaaaaa | closed",
  );
  expect(row("thread_state", { id: BACKUP, state: "closed" }, null)).toBe(`${BACKUP} | closed`);
  expect(row("read", { path: "a.ts" })).toBe("none");
  // Still arriving, or sent wrong.
  for (const args of [undefined, null, "x", {}, { id: 5, questions: "?", progress: 3 }])
    expect(row("thread_ask", args)).toBe("- | ");
});

test("an id still arriving is not shown: it would turn into the name a moment later", () => {
  for (let letters = 0; letters < BACKUP.length; letters += 1)
    expect(row("thread_update", { id: BACKUP.slice(0, letters) })).toBe("- | ");
  expect(row("thread_update", { id: "mother", text: "Done" })).toBe("mother | Done");
});

test("a text that came cut through an id does not end in a part of it", () => {
  const words = "word ".repeat(22);
  const text = `${words}${BACKUP} again`;
  const says = (given: string) => row("thread_update", { id: DISK, text: given }).split(" | ")[1];
  expect(says(text.slice(0, 120))).toBe(words.trim());
  expect(says(text)).toBe(`${words}The backu…`);
  expect(says(`see ${BACKUP.slice(0, 5)}`)).toBe("see my4pq");
});

test("long names and words are cut, never through an emoji", () => {
  const long = "😀".repeat(200);
  const call = threadCallWords(
    "thread_update",
    { id: BACKUP, text: long },
    new Map([[BACKUP, long]]),
  );
  expect(call?.thread).toBe(`${"😀".repeat(29)}…`);
  expect(call?.says).toBe(`${"😀".repeat(59)}…`);
});
