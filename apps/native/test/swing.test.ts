import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { ClientTraceReport } from "@omp-app/contracts";
import { STEADY, swingOn, swingWatch, TextTravel } from "../src/swing";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** What is told over these places of a list, one each frame. */
function told(places: readonly number[], frameMs = 16, finger = true): number[] {
  let swing = STEADY;
  const flung: number[] = [];
  for (const [frame, y] of places.entries()) {
    const seen = swingOn(swing, y, frame * frameMs, finger);
    swing = seen.swing;
    if (seen.flung !== null) flung.push(seen.flung);
  }
  return flung;
}

describe("text flung back and forth", () => {
  test("a list put back to its end at every other frame under a finger is told, with how far", () => {
    const fought = Array.from({ length: 60 }, (_, frame) => (frame % 2 === 0 ? 900 : 900 - frame));
    expect(told(fought).length).toBeGreaterThan(0);
    expect(Math.max(...told(fought))).toBeLessThanOrEqual(60);
  });

  test("a finger that goes down and up, a flick with its bounce at the end, and a list at rest are not", () => {
    const wave = Array.from({ length: 240 }, (_, frame) => 500 + 200 * Math.sin(frame / 12));
    const flick = [0, 80, 150, 210, 260, 300, 330, 338, 334, 330, 330, 330];
    const rest = Array.from({ length: 120 }, (_, frame) => 330 + (frame % 2));
    expect(told([...wave, ...flick, ...rest])).toEqual([]);
  });

  test("with no finger on the list a few turns are told, and a list going one way or settling once is not", () => {
    // A thread as it opened, from a phone's own report: the top of its last entry and its end in turns, before and after
    // its message box came.
    const opened = [470, 51, 470, 226, 51, 586, 51, 586, 51, 586, 572];
    expect(told(opened, 4, false)).toEqual([535, 535]);
    const placed = [0, 0, 470, 470, 586, 580, 586, 586];
    const grew = [586, 640, 700, 760, 700, 700];
    expect(told([...placed, ...grew], 16, false)).toEqual([]);
  });
});

test("a short chat that stays at its end while the keyboard goes is not flung, whatever its list's place does", () => {
  const text = new TextTravel();
  const at = (y: number, rows: number, list: number) =>
    text.to({
      contentOffset: { y },
      contentSize: { height: rows },
      layoutMeasurement: { height: list },
    });
  // The list grows by a frame of the keyboard, iOS takes it to its shorter end, and then its empty room grows too.
  const went = [538, 578, 618, 658, 698, 738, 778, 818, 858, 874].flatMap((list, frame, lists) => [
    at((lists[frame - 1] ?? 538) + 109 - list, (lists[frame - 1] ?? 538) + 109, list),
    at(109, list + 109, list),
  ]);
  expect(went).toEqual(went.map(() => 0));
  // A long chat's text moves as its place does: up with the keyboard, and with a finger.
  const long = new TextTravel();
  const places = [
    { y: 1_000, list: 874 },
    { y: 1_000, list: 800 },
    { y: 1_074, list: 800 },
    { y: 900, list: 800 },
  ].map(({ y, list }) =>
    long.to({
      contentOffset: { y },
      contentSize: { height: 1_874 },
      layoutMeasurement: { height: list },
    }),
  );
  expect(places).toEqual([0, 0, 74, -100]);
});

test("a swing's trace says where the list was at each step, and when the app put it to its end", () => {
  let at = 0;
  const traces: ClientTraceReport[] = [];
  const jumps: number[] = [];
  const watch = swingWatch(
    {
      noteEvent: (event) => void (event.type === "jump" && jumps.push(event.px ?? 0)),
      noteTrace: (report) => void traces.push(ClientTraceReport.parse(report)),
    },
    "chat",
    () => at,
  );
  for (let frame = 0; frame < 60; frame++) {
    at += 16;
    if (frame % 2 === 0) watch.put("end");
    watch.moved(
      {
        contentOffset: { y: frame % 2 === 0 ? 900.4 : -20 },
        contentSize: { height: 2_000 },
        layoutMeasurement: { height: 700 },
      },
      true,
    );
  }
  jest.runAllTimers();
  expect(jumps.length).toBeGreaterThan(1);
  // (One in thirty seconds.)
  expect(traces).toHaveLength(1);
  const [kind, app, list, ...steps] = traces[0]?.supported ?? [];
  expect([kind, app, list]).toEqual(["swing", "native", "chat"]);
  // The newest steps, as many as the server's log keeps, the rows' height and the list's where they changed.
  expect(steps.join(",").length).toBeLessThanOrEqual(270);
  expect(steps.at(-1)).toMatch(/^y(900|-20)-(0|16)$/);
  expect(steps.join(",")).toContain("end-16,y900-0,y-20-16,end-16");
  expect(steps.find((step) => step.startsWith("y"))).toContain("-r2000-l700-");
  // Lines that go down by themselves tell them, too, with the room the chat had at its end.
  at += 30;
  watch.laid(38);
  expect(watch.steps().slice(-2)).toEqual([expect.stringMatching(/^y-20-/), "laid-38-30"]);
});

describe("a thread that opens, from a phone's own report", () => {
  /** Its places, and how long after the one before iOS had each. */
  const flungOver = (places: readonly (readonly [y: number, ms: number, list?: number])[]) => {
    const jumps: number[] = [];
    const client = {
      noteEvent: (event: { type: string; px?: number }) => void jumps.push(event.px ?? 0),
      noteTrace: () => undefined,
    };
    const watch = swingWatch(client, "thread");
    let timestamp = 5_000;
    let list = 729;
    for (const [y, ms, height] of places) {
      timestamp += ms;
      list = height ?? list;
      watch.moved(
        {
          timestamp,
          contentOffset: { y },
          contentSize: { height: 3_122 },
          layoutMeasurement: { height: list },
        },
        false,
      );
    }
    jest.runAllTimers();
    return jumps;
  };

  test("places that iOS replaced within the same picture were seen by nobody", () => {
    const opened = [
      ...([
        [1_200, 0],
        [1_110, 0],
        [1_110, 0],
        [1_200, 1],
        [2_393, 0],
        [2_393, 0],
      ] as const),
      ...([
        [2_472, 67, 613],
        [2_393, 1],
        [2_472, 0],
      ] as const),
    ];
    expect(flungOver(opened)).toEqual([]);
  });

  test("the same places a picture each are told, also when the next two come within one picture", () => {
    const seen = [
      ...([
        [1_200, 0],
        [1_110, 16],
        [1_200, 16],
      ] as const),
      ...([
        [2_393, 16],
        [2_303, 16],
        [2_393, 16],
      ] as const),
    ];
    expect(flungOver(seen)).toEqual([90]);
    expect(flungOver([...seen, [2_393, 16], [2_393, 0], [2_393, 0]])).toEqual([90]);
  });
});
