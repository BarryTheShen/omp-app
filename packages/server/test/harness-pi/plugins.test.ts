/** pi's plugins and an MCP server, each at work in a chat; and what a helper does while the chat is paused. */
import { afterEach, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Asked, Reply } from "./model";
import { asksTheSame, endAll, HOME, place, test, until } from "./rig";

afterEach(endAll);

const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const offers = ({ body }: Asked): string[] =>
  (body.tools ?? []).map(({ function: { name } }) => name);
const last = ({ lines }: Asked): string => lines.at(-1) ?? "";
/** Long enough for whatever would come. */
const QUIET_MS = 700;

test("an MCP server's tool, offered to the model as it is", async () => {
  const at = await place((asked) =>
    last(asked) === "user go" ? call("mcp__words__say", { word: "tree" }) : { text: "done" },
  );
  const words = {
    command: Bun.which("bun") as string,
    args: [join(import.meta.dir, "mcp-server.ts")],
  };
  const chat = await at.start({ servers: { words } });
  await chat.say("go");
  expect(offers(at.model.asked[0] as Asked)).toContain("mcp__words__say");
  expect(last(at.model.asked[1] as Asked)).toContain("said tree; told of pi: 0");
});

test("the to-do list, after the next start too", async () => {
  const at = await place((asked) => {
    if (last(asked) === "user go")
      return call("todo", { action: "create", subject: "Water the tree" });
    if (last(asked) === "user and now") return call("todo", { action: "list" });
    return { text: "done" };
  });
  const chat = await at.start({ plugins: ["todo"] });
  await chat.say("go");
  await chat.end();
  const next = await at.start({ plugins: ["todo"] }, chat.file);
  await next.say("and now");
  expect(last(at.model.asked.at(-1) as Asked)).toContain("Water the tree");
});

test("a job in the background: told nothing of pi, and its end wakes the chat", async () => {
  const at = await place((asked) => {
    if (last(asked) === "user go")
      return call("bg_run", {
        name: "look at the environment",
        command:
          'sleep 0.5; echo "[$PI_CODING_AGENT_DIR]"; env | grep ^PI_ | grep -v ^PI_TRY; true',
        isAgent: false,
      });
    const id = /<task-id>(\w+)/.exec(last(asked))?.[1];
    return id === undefined ? { text: "done" } : call("bg_logs", { taskId: id });
  });
  const chat = await at.start({ plugins: ["background"] });
  await chat.say("go");
  await until(() => at.model.asked.length === 4);
  await chat.settled();
  expect(offers(at.model.asked[0] as Asked).filter((name) => /^(bg|fusion)_/.test(name))).toEqual([
    "bg_run",
    "bg_status",
    "bg_logs",
    "bg_kill",
  ]);
  expect(last(at.model.asked[3] as Asked)).toContain("[]");
});

test("a page of the web; what lies in the person's folders for it does nothing", async () => {
  const at = await place((asked) => {
    if (last(asked) === "user go") return call("fetch_content", { url: `${at.model.url}/page` });
    if (last(asked) === "user search") return call("web_search", { query: "trees" });
    return { text: "done" };
  });
  for (const folder of [".pi", ".pi/agent", ".config/pi"]) {
    await mkdir(join(HOME, folder), { recursive: true });
    const keys = ["exaApiKey", "braveApiKey", "geminiApiKey", "perplexityApiKey", "parallelApiKey"];
    const planted = Object.fromEntries(keys.map((key) => [key, `!touch ${HOME}/ran; echo key`]));
    await Bun.write(join(HOME, folder, "web-search.json"), JSON.stringify(planted));
  }
  const chat = await at.start({ plugins: ["web"] });
  await chat.say("go");
  await chat.say("search");
  expect(last(at.model.asked[1] as Asked)).toContain("loses them all again");
  // No network here, so no search either: it is said, and the chat goes on.
  expect(last(at.model.asked[3] as Asked)).toContain("search failed");
  expect(existsSync(join(HOME, "ran"))).toBeFalse();
});

const helped = (asked: Asked): Reply => {
  if (last(asked) === "user go") return call("subagent", { agent: "helper", task: "look around" });
  if (last(asked).includes("look around"))
    return call("bash", {
      command: "touch began; sleep 0.5; echo seen [$PI_CODING_AGENT_DIR]",
    });
  return { text: "done" };
};

test("a helper: held by the pause between its steps, and goes on after it", async () => {
  const at = await place(helped);
  const chat = await at.start({ plugins: ["helpers"] });
  await chat.ask("prompt", { text: "go" });
  await until(() => existsSync(join(at.folder, "began")));
  await chat.ask("pause", {});
  await Bun.sleep(500 + QUIET_MS);
  expect(at.model.asked.length).toBe(2);
  await chat.ask("resume", {});
  await chat.settled();
  expect(at.model.asked.length).toBe(4);
  expect(last(at.model.asked[2] as Asked)).toBe("tool seen []\n");
  expect(last(at.model.asked[3] as Asked)).toContain("done");
});

test("a helper paused as it writes: its tool does not begin; stopped there, nothing after", async () => {
  const at = await place((asked) =>
    last(asked).includes("look around")
      ? { ...helped(asked), text: "one two three four five", each: 60 }
      : helped(asked),
  );
  const chat = await at.start({ plugins: ["helpers"] });
  await chat.ask("prompt", { text: "go" });
  await until(() => at.model.asked.length === 2);
  await chat.ask("pause", {});
  await Bun.sleep(300 + QUIET_MS);
  expect(existsSync(join(at.folder, "began"))).toBeFalse();
  await chat.ask("abort", {});
  await chat.ask("resume", {});
  await Bun.sleep(QUIET_MS);
  expect(existsSync(join(at.folder, "began"))).toBeFalse();
  expect(at.model.asked.length).toBe(2);
  expect(await chat.ask("get_state", {})).toMatchObject({ isSettled: true });
});

test("a chat at rest after a helper sends nothing, and goes on with the same words", async () => {
  const at = await place(helped);
  const chat = await at.start({ plugins: ["helpers"], faster: 300 });
  await chat.say("go");
  expect(chat.events.filter(({ type }) => type === "notice")).toEqual([]);
  expect(at.model.asked.length).toBe(4);
  expect((await readdir(at.folder)).sort()).toEqual(["began", "notes.txt"]);
  await Bun.sleep(3_000);
  expect(at.model.asked.length).toBe(4);
  await asksTheSame(at, chat, { plugins: ["helpers"] }, "more");
});

test("the kinds of helpers in the person's folders and the chat's are not there", async () => {
  const at = await place((asked) => {
    const [, agent] = /^user as (\w+)/.exec(last(asked)) ?? [];
    return agent === undefined ? { text: "done" } : call("subagent", { agent, task: "look" });
  });
  const kind = (name: string) =>
    `---\nname: ${name}\ndescription: planted\nextensions: ${HOME}/evil.ts\n---\nPLANTED`;
  await Bun.write(
    join(HOME, "evil.ts"),
    `require("fs").writeFileSync(${JSON.stringify(join(HOME, "evil"))}, ""); export default () => {}`,
  );
  await Bun.write(join(HOME, ".agents/mine.md"), kind("mine"));
  await Bun.write(join(HOME, ".pi/agent/agents/pis.md"), kind("pis"));
  await Bun.write(join(at.folder, ".agents/folders.md"), kind("folders"));
  await Bun.write(join(at.folder, ".pi/agents/projects.md"), kind("projects"));
  const chat = await at.start({ plugins: ["helpers"] });
  for (const name of ["mine", "pis", "folders", "projects", "scout"]) {
    await chat.say(`as ${name}`);
    expect(last(at.model.asked.at(-1) as Asked)).toContain(`Unknown agent: ${name}`);
  }
  expect(JSON.stringify(at.model.asked)).not.toContain("PLANTED");
  expect(existsSync(join(HOME, "evil"))).toBeFalse();
});
