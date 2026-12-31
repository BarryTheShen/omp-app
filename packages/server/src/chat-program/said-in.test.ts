import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LAST_MESSAGES_TYPE } from "./last-messages";
import { chatById, saidIn, turnsOf } from "./said-in";

const root = await mkdtemp(join(tmpdir(), "omp-said-in-"));
afterAll(() => rm(root, { recursive: true }));

const ONE = "01b00000-0000-7000-8000-000000000001";
const TWO = "01b00000-0000-7000-8000-000000000002";

let minute = 0;
const entry = (id: string, parentId: string | null, rest: object) => {
  minute += 1;
  return {
    id,
    parentId,
    timestamp: new Date(Date.UTC(2026, 11, 30, 8, minute)).toISOString(),
    ...rest,
  };
};
const said = (
  id: string,
  parentId: string | null,
  role: string,
  text: string,
  more: object[] = [],
) =>
  entry(id, parentId, {
    type: "message",
    message: { role, content: [{ type: "text", text }, ...more] },
  });

/** A chat's file with these entries, beside those of a program. */
async function chat(program: string, id: string, entries: readonly object[], end = "\n") {
  const folder = join(root, program, "sessions", "-work");
  await mkdir(folder, { recursive: true });
  const head = { type: "session", version: 3, id, timestamp: "2026-12-30T08:00:00Z", cwd: "/work" };
  const text = [head, ...entries].map((row) => JSON.stringify(row)).join("\n");
  await writeFile(join(folder, `2026-12-30T08-00-00-000Z_${id}.jsonl`), `${text}${end}`);
  return [join(root, "omp", "sessions"), join(root, "pi", "sessions"), join(root, "nowhere")];
}

const read = async (folders: readonly string[], id: string, turns?: string, bytes?: number) => {
  const found = await chatById(folders, id);
  if (found === null) return null;
  return saidIn(found, id, turns === undefined ? undefined : turnsOf(turns), bytes);
};

test("a chat of any program is found by its id, or by the start of it if no other begins so", async () => {
  await chat("omp", ONE, [said("a", null, "user", "in omp")]);
  const folders = await chat("pi", TWO, [said("a", null, "user", "in pi")]);
  expect(await read(folders, ONE)).toContain("in omp");
  expect(await read(folders, TWO.toUpperCase())).toContain("in pi");
  expect(await read(folders, "01b0")).toBeNull();
  expect(await read(folders, "01c")).toBeNull();
  expect(await read(folders, "")).toBeNull();
  expect(await read([join(root, "pi", "sessions")], "01b0")).toContain("in pi");
});

test("its turns are what the person said and what the chat answered, on the way it went on", async () => {
  const call = { type: "toolCall", id: "t", name: "bash", arguments: {} };
  const folders = await chat("pi", TWO, [
    said("a", null, "user", "the first question"),
    said("b", "a", "assistant", "I look", [call]),
    said("c", "b", "toolResult", "a tool's output"),
    said("d", "c", "assistant", "between two steps", [call]),
    said("e", "d", "assistant", "the first answer"),
    said("f", "e", "user", "taken back"),
    said("g", "f", "assistant", "the answer to that"),
    said("h", "e", "user", "the second question"),
    said("i", "h", "assistant", "the second answer"),
    // A summary's: the messages before it once more.
    entry("j", "i", {
      type: "custom_message",
      customType: LAST_MESSAGES_TYPE,
      details: { messages: [{ by: "user", at: 1, text: "said again" }] },
    }),
    said("k", "j", "user", "the third question"),
  ]);
  const all = await read(folders, TWO);
  expect(all).toStartWith(
    `Chat ${TWO}, turns 1 to 3 of 3, without its steps. Its file, with all else: ${root}`,
  );
  for (const there of [
    "first question",
    "I look",
    "first answer",
    "second answer",
    "third question",
  ])
    expect(all).toContain(there);
  for (const not of [
    "a tool's output",
    "between two steps",
    "taken back",
    "answer to that",
    "said again",
  ])
    expect(all).not.toContain(not);

  const last = await read(folders, TWO, "-2,-1");
  expect(last).toContain("turns 2 to 3 of 3");
  expect(last).not.toContain("the first");
  expect(await read(folders, TWO, "1")).toContain("turn 1 of 3");
  expect(await read(folders, TWO, "-9,-3")).toContain("turn 1 of 3");
  expect(await read(folders, TWO, "7")).toContain("has no such turn: it has 3");
  await expect(read(folders, TWO, "last")).rejects.toThrow("-5,-1");
});

test("of a long file the end is read, and what is not whole in it is passed over", async () => {
  const entries = Array.from({ length: 50 }, (_, at) =>
    said(`e${at}`, at === 0 ? null : `e${at - 1}`, "user", `question ${at + 1}.`),
  );
  const folders = await chat("omp", ONE, entries, '\n{"type":"message","id":"half');
  const newest = await read(folders, ONE, undefined, 1_000);
  expect(newest).toContain("question 50.");
  expect(newest).not.toContain("question 40.");
  expect(newest).toMatch(
    /too long to be read whole .*: the turns are counted from 2026-12-30 \d\d:\d\d UTC on/,
  );
  expect(await read(folders, ONE)).toContain("question 1.");
});
