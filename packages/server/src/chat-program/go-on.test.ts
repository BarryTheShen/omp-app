import { expect, test } from "bun:test";
import { sumUpForAnother } from "./go-on";
import type { Entry } from "./last-messages";

let made = 0;
const entry = (type: string, rest: object): Entry => {
  made += 1;
  return { id: `e${made}`, type, timestamp: "2026-12-29T10:00:00.000Z", ...rest };
};
const said = (role: "user" | "assistant", text: string): Entry =>
  entry("message", { message: { role, content: [{ type: "text", text }] } });
/** Twenty rounds, the newest last, after the chat was summed up once. */
const LONG = [
  entry("compaction", { summary: "Until then: the roof." }),
  ...Array.from({ length: 20 }, (_, round) => [
    said("user", `question ${round}`),
    said("assistant", `answer ${round}`),
  ]).flat(),
];
const saidIn = (last: string): string[] => last.match(/(question|answer) \d+/g) ?? [];

test("a summary the chat's model writes for the other, and the last ten messages", async () => {
  const asked: string[] = [];
  const { summary, problem, last } = await sumUpForAnother(LONG, async (text) => {
    asked.push(text);
    return "## Goal\nA dry house\n";
  });
  expect(summary).toBe("## Goal\nA dry house");
  expect(problem).toBeUndefined();
  expect(asked.length).toBe(1);
  expect(saidIn(last)).toEqual(
    [15, 16, 17, 18, 19].flatMap((round) => [`question ${round}`, `answer ${round}`]),
  );
  // For somebody else than the one who wrote it.
  expect(last).toContain("The agent there, 2026-12-29 10:00 UTC:\n\n  answer 19");
  expect(last).not.toContain("You,");
});

test("without one: why, the summary the chat goes by itself, and more of the messages", async () => {
  const failed = await sumUpForAnother(LONG, async () => {
    throw new Error("429 The plan is used up.");
  });
  expect(failed).toMatchObject({
    summary: "Until then: the roof.",
    problem: "429 The plan is used up.",
  });
  expect(saidIn(failed.last).length).toBe(40);
  expect(await sumUpForAnother(LONG, async () => " \n")).toMatchObject({
    problem: "Its model wrote nothing.",
  });
  // One whose program has no way to ask, which was never summed up.
  const short = await sumUpForAnother(LONG.slice(1, 3), undefined);
  expect(short.summary).toBeNull();
  expect(short.problem).toContain("cannot write one");
  expect(saidIn(short.last)).toEqual(["question 0", "answer 0"]);
});

test("a chat in which nothing was said: its model is not asked", async () => {
  const none = await sumUpForAnother([entry("model_change", {})], async () => {
    throw new Error("asked");
  });
  expect(none).toEqual({ summary: null, last: "" });
});
