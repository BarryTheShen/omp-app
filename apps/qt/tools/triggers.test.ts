import { expect, test } from "bun:test";
import { BTW_COMMAND, withBtwCommand } from "../../ui/src/btw/btw";
import * as web from "../../ui/src/chat/triggers";
import * as qt from "../qml/triggers.mjs";

const texts = [
  "",
  "/",
  "/mo",
  "/model rest",
  " /model",
  "hello @",
  "hello @src/pa",
  "hello @src/pa rest",
  '@"lecture 3',
  '@"lecture 3" after',
  "@lecture 3",
  "@lecture 3 more words",
  "@lecture  3",
  "two @a @b",
  "line one\n@doc",
  "mail@example.com",
  'say @"quo"te',
  "@Lab report then",
];

test("the trigger at every caret of every text is the web's", () => {
  let cases = 0;
  for (const text of texts)
    for (let caret = 0; caret <= text.length; caret += 1)
      for (const taken of [[], ["@Lab report"], ["@lecture 3"]]) {
        expect(qt.findTrigger(text, caret, taken)).toEqual(web.findTrigger(text, caret, taken));
        cases += 1;
      }
  expect(cases).toBeGreaterThan(500);
});

const commands = withBtwCommand([
  { name: "model", description: "Pick a model", source: "builtin" },
  { name: "compact", description: "Compact", aliases: ["squash"], source: "builtin" },
  { name: "review", description: "A prompt", source: "prompt" },
  { name: "commit", description: "Commit", source: "skill" },
] as never);

test("commands match as the web's: start of a name or alias first, then within; /btw after the built-in ones", () => {
  for (const query of ["", "m", "co", "squ", "view", "zz", "BT"])
    expect(qt.matchCommands(commands, query)).toEqual(web.matchCommands(commands, query));
  const bare = [
    { name: "model", source: "builtin" },
    { name: "x", source: "prompt" },
  ];
  expect(qt.withBtwCommand(bare)).toEqual(withBtwCommand(bare as never));
  expect(qt.BTW_COMMAND).toEqual(BTW_COMMAND);
});

test("mentions, folder mentions, replacements and shell runs are the web's", () => {
  for (const path of ["src/app.ts", "my notes/a.md", 'say "hi".txt', "it's.md"]) {
    expect(qt.mentionText(path)).toBe(web.mentionText(path));
    expect(qt.folderMention(`${path}/`)).toBe(web.folderMention(`${path}/`));
  }
  const trigger = web.findTrigger("hello @src/pa rest", 13);
  expect(qt.replaceTrigger("hello @src/pa rest", trigger, "@src/app.ts ")).toEqual(
    web.replaceTrigger("hello @src/pa rest", trigger as web.Trigger, "@src/app.ts "),
  );
  for (const text of [
    "!ls -la",
    "!!secret",
    "$print(1)",
    "$$quiet()",
    "hello",
    "$$AMOJWTSECRET_2XUBD7NWOZ1U:L$$ is it",
    " !no",
  ])
    expect(qt.shellRun(text)).toEqual(web.shellRun(text));
});

test("rows and the box once one is taken: a command, a file, a folder", () => {
  const command = web.findTrigger("/mo", 3);
  const rows = qt.menuRows(command, commands, null);
  expect(rows[0]).toEqual({
    key: "/model",
    kind: "command",
    label: "/model",
    detail: "Pick a model",
  });
  expect(qt.takeRow("/mo", command, rows[0])).toEqual({ text: "/model ", caret: 7 });
  const mention = web.findTrigger("see @sr", 7);
  const found = [
    { path: "src", kind: "directory" },
    { path: "src app.ts", kind: "file" },
  ];
  const fileRows = qt.menuRows(mention, null, found);
  expect(fileRows.map((row: { label: string }) => row.label)).toEqual(["src/", "src app.ts"]);
  expect(qt.takeRow("see @sr", mention, fileRows[0])).toEqual({ text: "see @src/", caret: 9 });
  expect(qt.takeRow("see @sr", mention, fileRows[1])).toEqual({
    text: 'see @"src app.ts" ',
    caret: 18,
    mention: '@"src app.ts"',
  });
  expect(qt.menuWords(command, null, false)).toEqual({
    label: "omp's commands",
    empty: "Reading omp's commands…",
  });
  expect(qt.menuWords(mention, null, true).empty).toBe("Searching the folder…");
});

test("the extensions' rows: what is asked, and what an earlier answer gives the box as it is now, are the web's", () => {
  let offered = 0;
  for (const text of texts)
    for (let caret = 0; caret <= text.length; caret += 1) {
      const trigger = web.findTrigger(text, caret);
      if (trigger === null || trigger.kind !== "file") continue;
      const asked = web.askedAs(text, caret, trigger);
      expect(qt.askedAs(text, caret, trigger)).toEqual(asked);
      const link = "@[Birthday menu](siyuan:1) ";
      const rows = [
        {
          label: "Birthday menu",
          detail: "Notes",
          text: asked.text.slice(0, trigger.start) + link + asked.text.slice(asked.caret),
          caret: trigger.start + link.length,
        },
        { label: "elsewhere", text: `changed ${asked.text}`, caret: 3 },
      ];
      const answer = { start: trigger.start, asked, box: { text, caret }, rows };
      const typed = { text: `${text.slice(0, caret)}x${text.slice(caret)}`, caret: caret + 1 };
      for (const now of [{ text, caret }, typed])
        for (const start of [trigger.start, trigger.start + 1]) {
          const found = qt.offeredRows(answer, start, now);
          expect(found).toEqual(web.offeredRows(answer as never, start, now) as never);
          offered += found.length;
        }
      expect(qt.offeredRows(null, 0, typed)).toEqual([]);
    }
  expect(offered).toBeGreaterThan(50);
});

test("an extension's row follows the files, and goes into the box as the extension wrote it", () => {
  const text = "plan the @bir";
  const mention = web.findTrigger(text, text.length) as web.Trigger;
  const result = { text: "plan the @[Birthday menu](siyuan:1) ", caret: 36 };
  const rows = qt.menuRows(
    mention,
    null,
    [{ path: "birds.md", kind: "file" }],
    [{ label: "Birthday menu", detail: undefined, result }],
  );
  expect(
    rows.map((row: { kind: string; label: string; detail: string }) => [
      row.kind,
      row.label,
      row.detail,
    ]),
  ).toEqual([
    ["file", "birds.md", ""],
    ["extension", "Birthday menu", ""],
  ]);
  expect(qt.takeRow(text, mention, rows[1])).toEqual(result);
  expect(qt.menuWords(mention, null, false, rows).label).toBe("Files and more to mention");
  expect(qt.menuWords(mention, null, false, rows.slice(0, 1)).label).toBe("Files to mention");
});

test("a mention lists its own files, the latest found for a word, or the kept ones until the first answer", () => {
  const kept = [
    { path: "src/app.ts", kind: "file" },
    { path: "docs", kind: "directory" },
  ];
  const word = web.findTrigger("see @SRC", 8);
  const words = web.findTrigger("see @lecture 3", 14);
  const found = { start: 0, query: "x", found: [{ path: "x.ts", kind: "file" }] };
  expect(qt.listedFiles(word, null, kept)).toEqual([kept[0]]);
  expect(qt.listedFiles(word, found, kept)).toEqual(found.found);
  expect(qt.listedFiles(words, null, kept)).toEqual([]);
  expect(qt.listedFiles(words, found, kept)).toEqual([]);
  expect(qt.listedFiles(words, { ...found, start: 4 }, kept)).toEqual(found.found);
});

test("a mention of words that found nothing stays closed while the sentence goes on, and opens again before them", () => {
  const ended = { start: 4, query: "lecture 3 please" };
  const at = (text: string) => web.findTrigger(text, text.length);
  expect(qt.stillEnded(ended, at("see @lecture 3 please do"))).toBe(true);
  expect(qt.stillEnded(ended, at("see @lecture 3 pl"))).toBe(false);
  expect(qt.stillEnded(ended, at("and see @lecture 3 please do"))).toBe(false);
  expect(qt.stillEnded(ended, at("see @lecture"))).toBe(false);
  expect(qt.stillEnded(ended, null)).toBe(false);
  expect(qt.stillEnded(null, at("see @lecture 3 please do"))).toBe(false);
});
