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
  const bare = [{ name: "model", source: "builtin" }, { name: "x", source: "prompt" }];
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
  for (const text of ["!ls -la", "!!secret", "$print(1)", "$$quiet()", "hello", "$$AMOJWTSECRET_2XUBD7NWOZ1U:L$$ is it", " !no"])
    expect(qt.shellRun(text)).toEqual(web.shellRun(text));
});

test("rows and the box once one is taken: a command, a file, a folder", () => {
  const command = web.findTrigger("/mo", 3);
  const rows = qt.menuRows(command, commands, null);
  expect(rows[0]).toEqual({ key: "/model", kind: "command", label: "/model", detail: "Pick a model" });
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
  expect(qt.menuWords(command, null, false)).toEqual({ label: "omp's commands", empty: "Reading omp's commands…" });
  expect(qt.menuWords(mention, null, true).empty).toBe("Searching the folder…");
});
