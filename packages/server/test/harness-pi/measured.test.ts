/** How long a chat takes to open and to answer, and the memory it takes. Said, not judged. */
import { afterEach, expect } from "bun:test";
import { rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { SessionFileStore, StatsPort } from "@omp-app/contracts";
import { PERSONS_FOLDER_VARIABLE } from "../../src/chat-program/persons-settings";
import { crash, until } from "../e2e/whole-server";
import { appOn, computer, endAll as endApps } from "./app";
import { MadeServers, server, tool } from "./made-servers";
import { type Asked, isSummary, type Reply } from "./model";
import { endAll, picture, place, test } from "./rig";

afterEach(endAll);
afterEach(endApps);

async function memoryOf(pid: number): Promise<string> {
  const text = await Bun.file(`/proc/${pid}/smaps_rollup`).text();
  const mb = (name: string): number =>
    Math.round(Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1]) / 1024);
  return `${mb("Rss")} MB, ${mb("Pss")} MB of it its own share`;
}

test("a chat opens, answers and reads a picture", async () => {
  const at = await place(() => ({ text: "seen" }));
  const times: number[] = [];
  for (let nth = 0; nth < 5; nth++) {
    const from = performance.now();
    const chat = await at.start();
    times.push(Math.round(performance.now() - from));
    if (nth < 4) {
      await chat.end();
      continue;
    }
    await Bun.sleep(1_000);
    console.log("at rest, new:", await memoryOf(chat.child.pid));
    await chat.say("hello");
    await Bun.sleep(1_000);
    console.log("at rest, after an answer:", await memoryOf(chat.child.pid));
    const said = performance.now();
    let longest = 0;
    let read = false;
    const answers = (async () => {
      while (!read) {
        const from = performance.now();
        await chat.ask("get_state", {});
        longest = Math.max(longest, performance.now() - from);
        await Bun.sleep(5);
      }
    })();
    await chat.say("a large one", [picture(4_000, 3_000)]);
    read = true;
    await answers;
    console.log("meanwhile it answers within", Math.round(longest), "ms");
    console.log(
      "a picture of 4000 x 3000 answered after",
      Math.round(performance.now() - said),
      "ms",
    );
    expect(JSON.stringify(at.model.asked.at(-1)?.body.messages)).toContain("original 4000x3000");
  }
  console.log("until it says hello:", times.join(", "), "ms");
}, 60_000);

test("a chat with all three plugins", async () => {
  const at = await place(() => ({ text: "seen" }));
  const from = performance.now();
  const chat = await at.start({ plugins: ["web", "background", "todo"] });
  console.log("with the plugins, until it says hello:", Math.round(performance.now() - from), "ms");
  await chat.say("hello");
  await Bun.sleep(1_000);
  console.log("with the plugins, at rest:", await memoryOf(chat.child.pid));
  const { messages, tools = [] } = at.model.asked[0]?.body ?? { messages: [] };
  const letters = JSON.stringify(tools).length + JSON.stringify(messages[0]).length;
  console.log(tools.length, "tools and the instructions:", letters, "letters");
});

test("six helpers at once, of a person who wrote 40 KB of instructions and 60 skills", async () => {
  const at = await place(({ lines }) => {
    if (lines[1]?.startsWith("user look") === true)
      return lines.length === 2
        ? { calls: [{ name: "bash", args: { command: "until [ -e on ]; do sleep 0.05; done" } }] }
        : { text: "seen" };
    if (lines.at(-1) !== "user go") return { text: "ok" };
    const tasks = Array.from({ length: 6 }, (_, nth) => ({ task: `look ${nth}` }));
    return { calls: [{ name: "task", args: { tasks } }] };
  });
  const own = join(at.root, "person");
  await Bun.write(join(own, "AGENTS.md"), "Name every file by its whole path. ".repeat(1_170));
  for (let nth = 0; nth < 60; nth++)
    await Bun.write(
      join(own, `skills/skill-${nth}/SKILL.md`),
      `---\ndescription: ${`How the work of kind ${nth} is done here. `.repeat(6)}\n---\nIts words.\n`,
    );
  const mcp = new MadeServers({
    servers: [server("garden"), server("post"), server("wood")],
    tools: ["garden", "post", "wood"].flatMap((of) =>
      Array.from({ length: 30 }, (_, nth) => tool(of, `does_${nth}`)),
    ),
  });
  const chat = await at.start({
    plugins: ["web", "background", "todo"],
    env: { [PERSONS_FOLDER_VARIABLE]: own },
    mcp,
  });
  await chat.say("hello");
  await Bun.sleep(1_000);
  console.log("before them:", await memoryOf(chat.child.pid));
  await chat.ask("prompt", { text: "go" });
  const theirs = () => at.model.asked.filter(({ lines }) => lines[1]?.startsWith("user look"));
  await until(() => theirs().length === 6, 10_000);
  const asked = at.model.asked.find(({ lines }) => lines.at(-1) === "user go")?.at ?? 0;
  const after = theirs().map((each) => each.at - asked);
  console.log("each asks first after:", after.join(", "), "ms");
  const { messages, tools = [] } = theirs()[0]?.body ?? { messages: [] };
  console.log(
    `it is told ${JSON.stringify(messages[0]).length} letters and ${tools.length} tools of`,
    `${JSON.stringify(tools).length} letters`,
  );
  await Bun.sleep(1_000);
  console.log("six at work:", await memoryOf(chat.child.pid));
  await Bun.write(join(at.folder, "on"), "");
  await chat.settled();
  await Bun.sleep(1_000);
  console.log("after them:", await memoryOf(chat.child.pid));
}, 60_000);

/** 206 MB; `PAIRS=150000` makes it 3 GB (then with `TMPDIR` on a disk, and more memory for the container). */
const PAIRS = Number(process.env.PAIRS ?? 10_000);
const LONG_MS = 900_000;

/**
 * Writes `to`: the short chat in `from`, which was summed up, with a long past before it. Each hundred pairs of messages
 * like its first are followed by a summary.
 */
async function withPast(from: string, to: string): Promise<void> {
  const [title, head, ...entries] = (await Bun.file(from).text()).trimEnd().split("\n");
  const [first = "", second = ""] = entries.filter((entry) =>
    entry.startsWith('{"type":"message"'),
  );
  const summary = entries.find((entry) => entry.startsWith('{"type":"compaction"')) ?? "";
  const file = Bun.file(to).writer();
  file.write(`${title}\n${head}\n`);
  let nth = 0;
  let before: string | null = null;
  const put = (line: string, text = ""): void => {
    const id = `old-${nth++}`;
    const entry = { ...JSON.parse(line.replace(/the first|seen/, text)), id, parentId: before };
    file.write(`${JSON.stringify(entry)}\n`);
    before = id;
  };
  for (let pair = 1; pair <= PAIRS; pair++) {
    for (const line of [first, second])
      put(line, crypto.getRandomValues(Buffer.alloc(7_500)).toString("base64"));
    if (pair % 100 === 0) {
      put(summary);
      await file.flush();
    }
  }
  // It goes on from the last of them.
  file.write(`${entries.join("\n").replace('"parentId":null', `"parentId":"${before}"`)}\n`);
  await file.end();
  console.log("the file:", Math.round(Bun.file(to).size / 1e6), "MB");
}

const answers = ({ lines }: Asked): Reply => ({ text: isSummary(lines) ? "in short" : "seen" });
const settings = { compaction: { keepRecentTokens: 1 } };

test(
  "a long chat that was summed up again and again goes on",
  async () => {
    const at = await place(answers);
    const short = await at.start({ settings });
    await short.say("the first");
    await short.say("the second");
    await short.ask("compact", {});
    await short.say("the last");
    await short.end();
    const long = join(dirname(short.file), "long.jsonl");
    await withPast(short.file, long);
    const from = performance.now();
    const chat = await at.start({ settings }, long);
    console.log("until it says hello:", Math.round(performance.now() - from), "ms");
    const peak = /VmHWM:\s+(\d+)/.exec(await Bun.file(`/proc/${chat.child.pid}/status`).text());
    console.log("at the most:", Math.round(Number(peak?.[1]) / 1024), "MB");
    await chat.say("and now");
    await Bun.sleep(1_000);
    console.log("at rest, after an answer:", await memoryOf(chat.child.pid));
    const last = at.model.asked.at(-1)?.lines ?? [];
    expect(last.at(-1)).toBe("user and now");
    expect(last.length).toBeLessThan(10);
    expect((await chat.ask("get_state", {})).messageCount).toBe(2 * PAIRS + 8);
  },
  LONG_MS,
);

test(
  "the same chat in the app: the list, its opening, what it came to, an answer, and going back in it",
  async () => {
    const pc = await computer(answers, { settings });
    const timed = async <T>(what: string, act: () => Promise<T>): Promise<T> => {
      const before = process.memoryUsage.rss();
      let most = before;
      const watch = setInterval(() => {
        most = Math.max(most, process.memoryUsage.rss());
      }, 20);
      const from = performance.now();
      const answer = await act().finally(() => clearInterval(watch));
      const mb = Math.round((most - before) / 1e6);
      console.log(`${what}: ${Math.round(performance.now() - from)} ms, the server ${mb} MB more`);
      return answer;
    };
    let server = await pc.start();
    let app = appOn(server, pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    for (const text of ["the first", "the second"]) await app.say(threadId, text);
    await app.request(threadId, "compact", {});
    await app.say(threadId, "the last");
    await pc.stop(server);
    await crash(pc.folder);
    await withPast(sessionFile, `${sessionFile}.long`);
    await rename(`${sessionFile}.long`, sessionFile);

    server = await pc.start();
    app = appOn(server, pc.folder);
    const store = server.client.port(SessionFileStore);
    await timed("the list, as it knew the chat", app.listed);
    await timed("until it knows the chat as it is", () =>
      until(async () => (await app.listed())[0]?.messageCount === 2 * PAIRS + 6, LONG_MS),
    );
    await timed("until it is open", () => app.open({ threadId }));
    const { entries } = await timed("its newest messages", () =>
      store.readEntryWindow({ sessionFile, light: true, byteBudget: 262_144 }),
    );
    expect(JSON.stringify(entries.at(-1))).toContain("seen");
    const stats = server.client.port(StatsPort);
    const { chat } = await timed("what it came to", () => stats.chat({ file: sessionFile }));
    expect(chat?.requests).toBe(PAIRS + 3);
    await timed("what it came to, again", () => stats.chat({ file: sessionFile }));
    await timed("an answer", () => app.say(threadId, "and now"));
    // To before the first message of all, and to one in the middle.
    for (const entryId of ["old-0", `old-${PAIRS - (PAIRS % 2)}`]) {
      await timed(`back to ${entryId}`, () => app.request(threadId, "navigate_tree", { entryId }));
      await timed("an answer there", () => app.say(threadId, "from here"));
    }
  },
  LONG_MS,
);
