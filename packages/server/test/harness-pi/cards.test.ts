/** pi's tools as the app's cards draw them, and as pi finds them again. */
import { afterEach, expect } from "bun:test";
import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { asksTheSame, endAll, entriesOf, place, test, until } from "./rig";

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

/** The cards of a chat's file, in a line each. */
async function drawnOf(file: string) {
  const draw = await cards();
  const messages = (await entriesOf(file)).flatMap(({ message }) =>
    message === undefined ? [] : [message],
  );
  const results = messages.filter(({ role }) => role === "toolResult");
  const drawn = messages.flatMap(({ role, content }) => {
    const call =
      role === "assistant" && content.find((part: { type: string }) => part.type === "toolCall");
    if (!call) return [];
    return [
      `${call.name}: ${draw(
        call,
        results.find((each) => each.toolCallId === call.id),
      )}`,
    ];
  });
  return { drawn, results };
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
    `#!/bin/sh\nprintf '%s\\n' '${JSON.stringify({ type: "match", data })}'\n`,
  );
  await Bun.write(join(bin, "fd"), `#!/bin/sh\necho ${at.folder}/sub/x.txt\n`);
  for (const name of ["rg", "fd"]) await chmod(join(bin, name), 0o755);
  const env = { PATH: `${bin}:${process.env.PATH}` };
  const chat = await at.start({ env });
  await chat.say("go");

  const { drawn, results } = await drawnOf(chat.file);
  expect(drawn.map((card) => card.split(" ¦ ")[0]?.replace(/ wall .*/, ""))).toEqual([
    "read: notes.txt :1-5",
    "write: new.ts 3 lines",
    "edit: notes.txt +1 −1",
    "bash: echo out; exit 3",
    "grep: /WORDS/ in . i",
    "glob: sub/*.txt",
    "read: sub",
  ]);
  // An edit says no more than its diff.
  expect(drawn[2]).not.toContain("?");
  expect(drawn[3]).toContain("exit 3");
  expect(drawn[4]).toContain("notes.txt");
  expect(drawn[3]).toMatch(/wall \d+ms/);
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

test("a plugin's tool has the card of the app's that does the same: no raw arguments, no words of the plugin's own", async () => {
  const pages = [
    { title: "Trees", url: "https://trees.test/a" },
    { title: "Leaves", url: "https://trees.test/b" },
  ];
  const web = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => Response.json({ results: pages.map((page) => ({ ...page, text: "All of it" })) }),
  });
  const helper = (task: string) => ({ task });
  const calls = (job: string, page: string) => [
    { name: "web_search", args: { queries: ["trees", "leaves"] } },
    { name: "fetch_content", args: { url: page } },
    { name: "todo", args: { action: "create", tasks: [{ subject: "Dig" }, { subject: "Plant" }] } },
    { name: "todo", args: { action: "update", id: 2, status: "in_progress" } },
    { name: "todo", args: { action: "update", id: 2, status: "completed" } },
    { name: "bg_run", args: { name: "Wait for rain", command: "sleep 60", isAgent: false } },
    { name: "bg_status", args: {} },
    { name: "bg_kill", args: { taskId: job } },
    { name: "subagent", args: helper("Look around\nand say what is there") },
    { name: "subagent", args: { tasks: [helper("Look left"), helper("Look right")] } },
  ];
  const at = await place(({ lines }) => {
    if (!lines.some((line) => line.includes("go on, all of it"))) return { text: "nothing there" };
    const job = /\bb[0-9a-f]{8}\b/.exec(lines.join("\n"))?.[0] ?? "";
    const made = lines.filter((line) => line.startsWith("assistant →")).length;
    const call = calls(job, `${at.model.url}/page`)[made];
    return call === undefined ? { text: "done" } : { calls: [call] };
  });
  const given = {
    plugins: ["web", "todo", "background", "helpers"] as const,
    searchAt: `http://127.0.0.1:${web.port}`,
  };
  const chat = await at.start(given);
  await chat.say("go on, all of it");
  await until(async () => (await chat.ask("get_state", {})).isSettled);

  const { drawn, results } = await drawnOf(chat.file);
  expect(drawn.map((card) => card.split(" ¦ ")[0])).toEqual([
    "web_search: trees · leaves",
    expect.stringMatching(/^fetch: http:.*page$/),
    "todo: add Dig",
    "todo: start Plant",
    "todo: done Plant",
    "bash: sleep 60",
    "job: list",
    expect.stringMatching(/^job: cancel b\w+$/),
    "task: Look around",
    "task: Look left 2 tasks",
  ]);
  expect(drawn[0]).toContain("Leaves");
  expect(drawn[5]).toContain("async running");
  expect(drawn[6]).toMatch(/running .*Wait for rain/);
  expect(drawn[7]).toMatch(/cancelled .*Wait for rain/);
  // A helper's row: what it is called by the chat's list of them, its task, and its words.
  expect(drawn[8]).toMatch(/and say what is there Helper-1 done .*nothing there/);
  expect(drawn[9]).toMatch(/Helper-2 done Look left .*Helper-3 done Look right/);
  expect(drawn.join("\n")).not.toMatch(/\{ ?&quot;|Mission|fan-out/);
  expect(results.filter(({ isError }) => isError)).toEqual([]);
  await asksTheSame(at, chat, given, "on");
  web.stop(true);
});
