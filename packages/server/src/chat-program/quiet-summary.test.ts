import { expect, test } from "bun:test";
import { type QuietChat, QuietSummary } from "./quiet-summary";

const QUIET = { above: 100, quietMs: 20 };
/** Long enough for several looks. */
const looks = (): Promise<void> => Bun.sleep(150);

/** A chat in which the last thing was said a second ago, and how often it was summed up. */
function chat(more: Partial<QuietChat> = {}) {
  const at = { summed: 0, said: Date.now() - 1_000, log: [] as string[] };
  const quiet = new QuietSummary({
    idle: () => true,
    saidAt: () => at.said,
    holds: () => 101,
    sumUp: async () => {
      at.summed += 1;
    },
    log: (line) => at.log.push(line),
    ...more,
  });
  return { at, quiet, set: quiet.methods.summarise_when_quiet };
}

test("a chat that is quiet with much in it is summed up, again only once something more was said", async () => {
  let holds = 101;
  const { at, quiet, set } = chat({
    holds: () => holds,
    sumUp: async () => {
      at.summed += 1;
      holds = 0;
    },
  });
  await looks();
  expect(at.summed).toBe(0);
  await set(QUIET);
  await looks();
  expect(at.summed).toBe(1);
  holds = 101;
  at.said = Date.now();
  await looks();
  expect(at.summed).toBe(2);
  quiet.end();
  holds = 101;
  at.said = Date.now();
  await looks();
  expect(at.summed).toBe(2);
});

test("not while something runs in it, while it holds little or nobody knows how much, before anything was said, nor in a normal chat", async () => {
  const all = [
    chat({ idle: () => false }),
    chat({ holds: () => 100 }),
    chat({ holds: () => undefined }),
    chat({ saidAt: () => undefined }),
    chat({ saidAt: () => Date.now() }),
  ];
  for (const { set } of all) await set(QUIET);
  const normal = chat();
  await normal.set(QUIET);
  await normal.set({ above: null });
  await looks();
  expect([...all, normal].map(({ at }) => at.summed)).toEqual([0, 0, 0, 0, 0, 0]);
  for (const { quiet } of all) quiet.end();
});

test("one that came to nothing is tried once more, and one that takes long is not begun twice", async () => {
  const failing = chat({
    sumUp: async () => {
      failing.at.summed += 1;
      throw new Error("no such model");
    },
  });
  const slow = chat({
    sumUp: async () => {
      slow.at.summed += 1;
      await Bun.sleep(1_000);
    },
  });
  await failing.set(QUIET);
  await slow.set(QUIET);
  await looks();
  expect(failing.at.summed).toBe(2);
  expect(failing.at.log).toEqual(Array(2).fill("quiet summary failed: no such model"));
  expect(slow.at.summed).toBe(1);
  failing.quiet.end();
  slow.quiet.end();
});
