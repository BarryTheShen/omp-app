import { expect, test } from "bun:test";
import {
  type ThreadNames,
  threadWords,
  withoutOpenThreadId,
  withThreadNames,
} from "../src/core/thread-names";

const DISK = "mx772rugka1b7v";
const known: ThreadNames = new Map([
  [DISK, "The disk is almost full"],
  ["mx1111aaaa2222", null],
]);

const wordsFor = (name: string | null, before: string, after = ""): string =>
  threadWords(DISK, name, before, after).words;

test("a name stands for the id, on one line and cut when it is long; without one the id stays", () => {
  expect(wordsFor("The  disk\nis full", "See ")).toBe("The disk is full");
  expect(wordsFor(null, "See ")).toBe(DISK);
  expect(wordsFor("  ", "See ")).toBe(DISK);
  const long = wordsFor("word ".repeat(40), "See ");
  expect(long.length).toBeLessThanOrEqual(60);
  expect(long.endsWith("word…")).toBe(true);
  // Never half an emoji.
  expect(wordsFor(`${"a".repeat(58)}😀 and more`, "See ")).toBe(`${"a".repeat(58)}…`);
});

test("a line that says the name already gets the word thread; one word of it may stand for anything else", () => {
  const name = "The disk is almost full";
  expect(wordsFor(name, '- **"The disk is almost full"** (')).toBe("thread");
  expect(wordsFor(name, "**The disk is almost full:** the question is in ")).toBe("thread");
  expect(wordsFor(name, "The disk is almost full.\nMore in ")).toBe(name);
  expect(wordsFor(name, "The disk is almost fuller, see ")).toBe(name);
  expect(wordsFor("Backups", "Backups run again, see ")).toBe("Backups");
  expect(wordsFor("Backups", "- Backups (")).toBe("thread");
  expect(wordsFor("备份", "备份 (")).toBe("thread");
  expect(wordsFor("😀", "See ")).toBe("😀");
});

test("a name that follows its id stands for both", () => {
  const name = "The disk is almost full";
  const also = (after: string) => threadWords(DISK, name, "Thread ", after);
  for (const said of [` "${name}"`, ` ("${name}")`, `, “${name}”`, ` (${name})`])
    expect(also(`${said}, closed`)).toEqual({ words: name, also: said.length });
  // Not quoted, not whole, or with more in the brackets: it is the sentence that goes on.
  for (const after of [` ${name} again`, ` "${name} again"`, ` ("${name}", closed)`, ""])
    expect(also(after)).toEqual({ words: name, also: 0 });
});

test("a line of plain text names its threads, and leaves paths and other words", () => {
  const nameOf = (id: string) => known.get(id);
  expect(withThreadNames(`The steps are in ${DISK}, as is mx1111aaaa2222`, nameOf)).toBe(
    "The steps are in The disk is almost full, as is mx1111aaaa2222",
  );
  for (const text of [`threads/${DISK}.files/a.jpg`, `id=${DISK}`, `${DISK}.jsonl`, "no one here"])
    expect(withThreadNames(text, nameOf)).toBe(text);
  expect(withThreadNames(`It is in ${DISK}.`, nameOf)).toBe("It is in The disk is almost full.");
  expect(withThreadNames(`Closed ${DISK} ("The disk is almost full"). See ${DISK}`, nameOf)).toBe(
    "Closed The disk is almost full. See thread",
  );
});

test("while it is written, an id shows only once it is whole", () => {
  const text = `See \`${DISK}\`, ${DISK}.`;
  const shown = Array.from({ length: text.length + 1 }, (_, at) =>
    withoutOpenThreadId(text.slice(0, at), known),
  );
  const code = `See \`${DISK}\``;
  expect([...new Set(shown)]).toEqual([
    "",
    "S",
    "Se",
    "See",
    "See ",
    code,
    `${code},`,
    `${code}, `,
    `${code}, ${DISK}`,
    text,
  ]);
  expect(withoutOpenThreadId("see `mx77", known)).toBe("see ");
  expect(withoutOpenThreadId(`see \`${DISK}`, known)).toBe("see ");
  expect(withoutOpenThreadId(`see ${DISK}`, known)).toBe(`see ${DISK}`);
  // The backtick before it ends a piece of code.
  expect(withoutOpenThreadId("`run`m", known)).toBe("`run`");
  expect(withoutOpenThreadId("see `thread", known)).toBe("see `thread");
  expect(withoutOpenThreadId("```", known)).toBe("```");
  expect(withoutOpenThreadId("see mx77", null)).toBe("see mx77");
});
