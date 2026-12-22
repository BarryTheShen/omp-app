import { describe, expect, test } from "bun:test";
import { MOST_MOMENT_STEPS } from "@omp-app/contracts";
import { notePlace, noteStep, recorded, stepsAround, timed } from "./recorder";

/** Each test records in its own stretch of the clock, ten minutes after the one before. */
let from = 0;
function stretch(): number {
  from += 600_000;
  return from;
}

describe("the app's recording around a moment", () => {
  test("says what led to it and what happened in it, in its own time, and nothing older or later", () => {
    const at = stretch();
    noteStep("answer A0.todos.list", { took: 300, ms: 2 }, at - 9_000);
    noteStep("tap", {}, at - 1_200);
    noteStep(
      "answer A0.threads.list",
      { took: 4_000.4, ms: 12.6, kb: 97.04, call: "17" },
      at - 900,
    );
    noteStep("drew chat", { ms: 180, n: 40 }, at + 50);
    noteStep("tap", {}, at + 5_000);
    expect(stepsAround(at, at + 400)).toEqual([
      { at: -1_200, what: "tap" },
      { at: -900, what: "answer A0.threads.list", took: 4_000, ms: 13, kb: 97, call: "17" },
      { at: 50, what: "drew chat", ms: 180, n: 40 },
    ]);
  });

  test("the same step in a row is one, done so many times; answers stay apart, as each was waited for by itself", () => {
    const at = stretch();
    for (let n = 0; n < 5; n++) noteStep("news chat", { ms: 4, kb: 1.5 }, at + n * 50);
    noteStep("news chat", { ms: 4 }, at + 2_000);
    noteStep("answer A0.threads.read", { took: 100, ms: 1 }, at + 2_100);
    noteStep("answer A0.threads.read", { took: 100, ms: 1 }, at + 2_110);
    expect(stepsAround(at, at + 3_000)).toEqual([
      { at: 0, what: "news chat", ms: 20, kb: 7.5, times: 5 },
      { at: 2_000, what: "news chat", ms: 4 },
      { at: 2_100, what: "answer A0.threads.read", took: 100, ms: 1 },
      { at: 2_110, what: "answer A0.threads.read", took: 100, ms: 1 },
    ]);
  });

  test("a recording too long keeps the pings, quick as they are: they say it was not the network", () => {
    const at = stretch();
    noteStep("ping", { took: 9 }, at + 100);
    for (let n = 0; n < 2 * MOST_MOMENT_STEPS; n++)
      noteStep(`answer A0.part${n}.read`, { took: 200 + n, ms: 3 }, at + 200 + n);
    const steps = stepsAround(at, at + 2_000, [{ what: "ping", at: at + 1_900 }]);
    expect(steps.length).toBe(MOST_MOMENT_STEPS);
    expect(steps.filter((step) => step.what.includes("ping"))).toEqual([
      { at: 100, what: "ping", took: 9 },
      { at: 1_900, what: "waiting for ping", took: 100 },
    ]);
  });

  test("a recording too long keeps what the person did and what held the app or was waited for longest", () => {
    const at = stretch();
    noteStep("finger scrolls", {}, at + 1);
    for (let n = 0; n < 100; n++) noteStep(`small ${n}`, { ms: 1 }, at + 10 + n);
    noteStep("drew chat", { ms: 300 }, at + 200);
    noteStep("ping", { took: 4_000 }, at + 300);
    const steps = stepsAround(at, at + 5_000);
    expect(steps.length).toBe(MOST_MOMENT_STEPS);
    expect(steps[0]?.what).toBe("finger scrolls");
    expect(steps.slice(-2).map((step) => step.what)).toEqual(["drew chat", "ping"]);
  });

  test("a call still without its answer is told as waited for so far", () => {
    const at = stretch();
    expect(
      stepsAround(at, at + 1_500, [{ what: "A0.app.health", at: at - 200, call: "9" }]),
    ).toEqual([{ at: -200, what: "waiting for A0.app.health", took: 1_700, call: "9" }]);
  });

  test("a timed step gives back what it ran and says how long it held the app", () => {
    const at = performance.now();
    expect(
      timed(
        "worked out rows",
        () => [1, 2, 3],
        (rows) => ({ n: rows.length }),
      ),
    ).toEqual([1, 2, 3]);
    const step = stepsAround(at).find((one) => one.what === "worked out rows");
    expect(step?.n).toBe(3);
    expect(step?.ms).toBeGreaterThanOrEqual(0);
  });

  test("an event says where the person was and when it began; only one a person could notice carries its recording", () => {
    notePlace({ screen: "Chat", chat: "01a1" });
    const began = performance.now() - 2_000;
    noteStep("drew chat", { ms: 5 }, began + 10);
    const slow = recorded({ type: "wait", name: "chat: older messages", ms: 2_000 }, began);
    expect(slow).toMatchObject({ type: "wait", ms: 2_000, screen: "Chat", chat: "01a1" });
    expect(Math.abs((slow.at ?? 0) - (Date.now() - 2_000))).toBeLessThan(50);
    expect(slow.steps?.some((step) => step.what === "drew chat")).toBe(true);
    notePlace({ chat: null });
    const quick = recorded({ type: "wait", name: "jobs: list", ms: 200, screen: "jobs" }, began);
    expect(quick.steps).toBeUndefined();
    expect(quick.screen).toBe("jobs");
    expect(quick.chat).toBeUndefined();
  });
});
