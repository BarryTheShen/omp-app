import { expect, test } from "bun:test";
import { type HostAnswer, SendOnce } from "./send-once";

function host() {
  const answers: [string, HostAnswer][] = [];
  const sends = new SendOnce((id, answer) => answers.push([id, answer]));
  /** One request of the host's: `answer` as it answers a first one. */
  const ask = (id: string, sendId: string, answer: HostAnswer) =>
    sends.take(id, sendId, async () => {
      answers.push([id, answer]);
      sends.answered(id, answer);
    });
  return { answers, sends, ask };
}
const follows: HostAnswer = { ok: true, result: { resultFollows: true } };
const none: HostAnswer = { ok: true, result: { resultFollows: false } };

test("a message sent again is told that a result follows only while it does", async () => {
  const { answers, sends, ask } = host();
  await ask("1", "a", follows);
  await ask("2", "a", none);
  expect(answers).toEqual([
    ["1", follows],
    ["2", follows],
  ]);
  sends.over("1");
  await ask("3", "a", follows);
  expect(answers.at(-1)).toEqual(["3", none]);
});

test("a message sent again before the first has its answer is taken once: both get it", async () => {
  const { answers, sends, ask } = host();
  // One said during a summary waits for its end, and the server may be another one by then.
  await sends.take("1", "a", async () => undefined);
  const again = ask("2", "a", none);
  await Promise.resolve();
  expect(answers).toEqual([]);
  answers.push(["1", follows]);
  sends.answered("1", follows);
  await again;
  expect(answers).toEqual([
    ["1", follows],
    ["2", follows],
  ]);
});

test("what else is taken once keeps its answer, and a refused one goes through again", async () => {
  const { answers, sends, ask } = host();
  const removed: HostAnswer = { ok: true, result: { removed: true, text: "one" } };
  await ask("1", "a", removed);
  sends.over("1");
  await ask("2", "a", none);
  expect(answers.at(-1)).toEqual(["2", removed]);

  const refused: HostAnswer = { ok: false, error: { code: "agent_busy", message: "busy" } };
  await ask("3", "b", refused);
  sends.over("3");
  await ask("4", "b", follows);
  expect(answers.at(-1)).toEqual(["4", follows]);
});
