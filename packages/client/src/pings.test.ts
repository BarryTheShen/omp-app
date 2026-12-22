import { describe, expect, test } from "bun:test";
import { Pings } from "./pings";
import { stepsAround } from "./recorder";

function setup(waits: () => number[] = () => []) {
  const sent: { answer: () => void; fail: () => void }[] = [];
  const pings = new Pings(
    () =>
      new Promise<void>((resolve, reject) => {
        sent.push({ answer: resolve, fail: () => reject(new Error("no answer")) });
      }),
    waits,
  );
  return { pings, sent };
}
/** A made-up clock far from the real one, so what a test's pings note stays out of the last test's recording. */
const madeUp = () => performance.now() + 600_000;
const settled = () => new Promise<void>((resolve) => setTimeout(resolve));

describe("pings beside the app's link", () => {
  test("go every 30 s while the app is used, and every 2 s while a call waits; never two at once", async () => {
    let waiting: number[] = [];
    const { pings, sent } = setup(() => waiting);
    const from = madeUp();
    for (let ms = 0; ms <= 40_000; ms += 100) {
      pings.tick(from + ms);
      sent.at(-1)?.answer();
      await settled();
    }
    expect(sent.length).toBe(2);
    waiting = [100, 900];
    for (let ms = 40_100; ms <= 46_100; ms += 100) {
      pings.tick(from + ms);
      sent.at(-1)?.answer();
      await settled();
    }
    // At 40.1, 42.1, 44.1 and 46.1 s.
    expect(sent.length).toBe(6);
    pings.tick(from + 50_000);
    pings.tick(from + 60_000);
    // The one of 50 s has no answer yet.
    expect(sent.length).toBe(7);
  });

  test("a call that waits by design (a shell command) asks for none", async () => {
    const { pings, sent } = setup(() => [300_000]);
    const from = madeUp();
    pings.tick(from);
    sent[0]?.answer();
    await settled();
    pings.tick(from + 5_000);
    expect(sent.length).toBe(1);
  });

  test("each goes into the recording with how long it took, or as lost", async () => {
    const { pings, sent } = setup(() => [1_000]);
    const from = performance.now();
    pings.tick(from);
    sent[0]?.answer();
    await settled();
    pings.tick(from + 2_100);
    sent[1]?.fail();
    await settled();
    const steps = stepsAround(from, from + 3_000).filter((step) => step.what.startsWith("ping"));
    expect(steps.map((step) => step.what)).toEqual(["ping", "ping lost"]);
    expect(steps[0]?.took).toBeGreaterThanOrEqual(0);
  });
});
