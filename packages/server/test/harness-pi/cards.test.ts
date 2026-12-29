/** pi's tools as the app's cards draw them, and as pi finds them again. */
import { afterEach, expect } from "bun:test";
import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { asksTheSame, endAll, entriesOf, place, test } from "./rig";

afterEach(endAll);

/** The app's own cards, as text. Read by their path: this package does not know the app's. */
async function cards() {
  const ui = join(import.meta.dir, "../../../../apps/ui/src");
  const { createElement } = await import(Bun.resolveSync("react", ui));
  const { renderToStaticMarkup } = await import(Bun.resolveSync("react-dom/server", ui));
  const { resolveToolRenderer } = await import(
    join(ui, "vendor/collab-web/tool-render/registry.ts")
  );
  return (call: { name: string; arguments: object }, result: unknown): string => {
    const { Summary, Body } = resolveToolRenderer(call.name);
    const props = { name: call.name, args: call.arguments, result };
    return [Summary, Body]
      .map((part) => renderToStaticMarkup(createElement(part, props)))
      .join(" ¦ ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  };
}

const CALLS = [
  { name: "read", args: { path: "notes.txt", offset: 1, limit: 5 } },
  { name: "write", args: { path: "new.ts", content: "const a = 1;\nconst b = 2;\n" } },
  { name: "edit", args: { path: "notes.txt", edits: [{ oldText: "notes", newText: "words" }] } },
  { name: "bash", args: { command: "echo out; exit 3", timeout: 5 } },
  { name: "grep", args: { pattern: "WORDS", ignoreCase: true, path: "." } },
  { name: "find", args: { pattern: "*.txt", path: "sub" } },
  { name: "ls", args: { path: "sub" } },
];
const SHOWN = ["read", "write", "edit", "bash", "grep", "glob", "read"];

test("each has the card of the app's tool that does the same, with what it did in it", async () => {
  const at = await place(({ lines }) => {
    // One after another, as each works on what the one before left.
    const call = CALLS[lines.filter((line) => line.startsWith("tool")).length];
    return call === undefined ? { text: "done" } : { calls: [call] };
  });
  const bin = join(at.root, "bin");
  await mkdir(join(at.folder, "sub"));
  await Bun.write(join(at.folder, "sub/x.txt"), "x");
  await mkdir(bin);
  const data = { path: { text: "notes.txt" }, lines: { text: "the words\n" }, line_number: 1 };
  await Bun.write(
    join(bin, "rg"),
    `#!/bin/sh\necho '${JSON.stringify({ type: "match", data })}'\n`,
  );
  await Bun.write(join(bin, "fd"), `#!/bin/sh\necho ${at.folder}/sub/x.txt\n`);
  for (const name of ["rg", "fd"]) await chmod(join(bin, name), 0o755);
  const env = { PATH: `${bin}:${process.env.PATH}` };
  const chat = await at.start({ env });
  await chat.say("go");

  const draw = await cards();
  const messages = (await entriesOf(chat.file)).flatMap(({ message }) =>
    message === undefined ? [] : [message],
  );
  const drawn = messages.flatMap(({ role, content }) => {
    const call = content.find((part: { type: string }) => part.type === "toolCall");
    if (role !== "assistant" || call === undefined) return [];
    const result = messages.find(({ toolCallId }) => toolCallId === call.id);
    return [`${call.name}: ${draw(call, result)}`];
  });
  expect(drawn.map((card) => card.split(" ¦ ")[0]?.replace(/ wall .*/, ""))).toEqual([
    "read: notes.txt :1-5",
    "write: new.ts 3 lines",
    "edit: notes.txt +1 −1",
    "bash: echo out; exit 3",
    "grep: /WORDS/ in . i",
    "glob: sub/*.txt",
    "read: sub",
  ]);
  expect(drawn[3]).toContain("exit 3");
  expect(drawn[3]).toMatch(/wall \d+ms/);
  const results = messages.filter(({ role }) => role === "toolResult");
  expect(results.map(({ toolName }) => toolName)).toEqual(SHOWN);
  // What the page hears while they run has the same names.
  const heard = chat.events.flatMap((event) =>
    event.type === "tool_execution_start" ? [event.toolName] : [],
  );
  expect(heard).toEqual(SHOWN);
  // The model finds its own calls.
  const last = await asksTheSame(at, chat, { env }, "on");
  expect(last.filter((line) => line.startsWith("assistant →"))).toEqual(
    CALLS.map(({ name }) => `assistant → ${name}`),
  );
});
