/** How long a chat takes to open and to answer, and the memory it takes. Said, not judged. */
import { afterEach, expect } from "bun:test";
import { dirname, join } from "node:path";
import { isSummary } from "./model";
import { endAll, picture, place, test } from "./rig";

afterEach(endAll);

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

test("a chat with all four plugins", async () => {
  const at = await place(() => ({ text: "seen" }));
  const from = performance.now();
  const chat = await at.start({ plugins: ["web", "background", "todo", "helpers"] });
  console.log("with the plugins, until it says hello:", Math.round(performance.now() - from), "ms");
  await chat.say("hello");
  await Bun.sleep(1_000);
  console.log("with the plugins, at rest:", await memoryOf(chat.child.pid));
  const { messages, tools = [] } = at.model.asked[0]?.body ?? { messages: [] };
  const letters = JSON.stringify(tools).length + JSON.stringify(messages[0]).length;
  console.log(tools.length, "tools and the instructions:", letters, "letters");
});

/** 206 MB; `PAIRS=150000` makes it 3 GB (then with `TMPDIR` on a disk, and more memory for the container). */
const PAIRS = Number(process.env.PAIRS ?? 10_000);

test("a long chat that was summed up again and again goes on", async () => {
  const at = await place(({ lines }) => ({ text: isSummary(lines) ? "in short" : "seen" }));
  const settings = { compaction: { keepRecentTokens: 1 } };
  const short = await at.start({ settings });
  await short.say("the first");
  await short.say("the second");
  await short.ask("compact", {});
  await short.say("the last");
  await short.end();
  const [title, head, ...entries] = (await Bun.file(short.file).text()).trimEnd().split("\n");
  const [first = "", second = ""] = entries.filter((entry) =>
    entry.startsWith('{"type":"message"'),
  );
  const summary = entries.find((entry) => entry.startsWith('{"type":"compaction"')) ?? "";
  // Each hundred pairs of messages like the first are followed by a summary; the chat itself comes last.
  const long = join(dirname(short.file), "long.jsonl");
  const file = Bun.file(long).writer();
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
  console.log("the file:", Math.round(Bun.file(long).size / 1e6), "MB");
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
}, 600_000);
