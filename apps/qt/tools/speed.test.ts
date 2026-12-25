// The Speed part's words and numbers are the web's: the same days, versions, moments and steps through both.
import { expect, test } from "bun:test";
import type { MomentsSummary } from "@omp-app/contracts";
import { problemWords as webProblem } from "../../ui/src/dashboard/problems";
import * as web from "../../ui/src/dashboard/speed";
import * as qt from "../qml/speed.mjs";

const NOW = new Date(2026, 11, 22, 18, 30).getTime();
const none = { network: 0, server: 0, design: 0, app: 0, unexplained: 0 };
const minutes = (n: number): number => n * 60_000;

const SUMMARY: MomentsSummary = {
  devices: [
    { device: "iphone", useMs: minutes(90) },
    { device: "omp-desktop-qt", useMs: minutes(12) },
  ],
  device: "iphone",
  days: [
    { day: "2026-12-05", useMs: minutes(50), moments: 400, blames: { ...none, network: 400 } },
    {
      day: "2026-12-09",
      useMs: minutes(33),
      moments: 74,
      blames: { ...none, network: 60, app: 14 },
    },
    { day: "2026-12-20", useMs: minutes(2), moments: 1, blames: { ...none, server: 1 } },
    { day: "2026-12-21", useMs: 20_000, moments: 2, blames: { ...none, app: 2 } },
    {
      day: "2026-12-22",
      useMs: minutes(65),
      moments: 5,
      blames: { ...none, network: 2, design: 2, unexplained: 1 },
    },
  ],
  versions: [
    {
      app: "0.3.2300 1797900000000",
      server: "0.3.2300",
      from: new Date(2026, 11, 19, 9, 5).getTime(),
      useMs: minutes(30),
      moments: 10,
      blames: { ...none, app: 10 },
    },
    {
      app: "main-abc.js",
      server: "0.3.2325",
      from: new Date(2026, 11, 21, 0, 0).getTime(),
      useMs: minutes(20),
      moments: 40,
      blames: { ...none, app: 40 },
    },
    {
      app: "main-old.js",
      server: null,
      from: new Date(2026, 11, 22, 12, 0).getTime(),
      useMs: minutes(40),
      moments: 6,
      blames: { ...none, network: 6 },
    },
    {
      app: "x",
      server: "0.3.2341",
      from: NOW,
      useMs: 0,
      moments: 0,
      blames: none,
    },
  ],
  of: { day: "2026-12-22" },
  kinds: [],
};

test("whose the moments were, by name", () => {
  expect(qt.BLAMES).toEqual(web.BLAMES as typeof qt.BLAMES);
  expect(qt.SPEED_DAYS).toBe(web.SPEED_DAYS);
});

test("why it could not be read, as the web says it", () => {
  for (const words of ["Unknown port: A0.moments", "Unknown method: A0.moments.recent"])
    expect(qt.problemWords(words, "read what happened")).toBe(
      webProblem(
        new Error(words),
        "How smoothly your apps run comes with the next server update.",
        "",
      ),
    );
  expect(qt.problemWords("No connection.", "read what happened")).toBe(
    webProblem(new Error("No connection."), "", "read what happened"),
  );
});

test("the bars, by day and by version", () => {
  for (const by of ["day", "version"] as const)
    expect(qt.speedBars(SUMMARY, by, NOW)).toEqual(web.speedBars(SUMMARY, by, NOW) as never);
  // Worse than the one before, and better again.
  expect(qt.speedBars(SUMMARY, "version", NOW).map((bar) => bar.against)).toEqual([
    null,
    "worse",
    "better",
    null,
  ]);
});

test("the headline: today's, a day long ago, too little use, and never used", () => {
  const upTo = (count: number): MomentsSummary => ({
    ...SUMMARY,
    days: SUMMARY.days.slice(0, count),
  });
  for (const count of [0, 1, 2, 3, 4, 5])
    expect(qt.speedHeadline(upTo(count), NOW)).toEqual(web.speedHeadline(upTo(count), NOW));
});

test("the part opens on the last bar used, and keeps the one picked while it is there", () => {
  const bars = qt.speedBars(SUMMARY, "version", NOW);
  expect(qt.chosenBar(bars, null)?.key).toBe("main-old.js");
  expect(qt.chosenBar(bars, "main-abc.js")?.key).toBe("main-abc.js");
  expect(qt.chosenBar(bars, "gone")?.key).toBe("main-old.js");
  expect(qt.chosenBar(bars, "x")?.key).toBe("main-old.js");
  expect(qt.chosenBar([], null)).toBeNull();
});

test("amounts, times, kinds and devices in words", () => {
  for (const ms of [0, 7.4, 999, 1_000, 2_949, 9_949, 9_950, 65_000])
    expect(qt.amountWords(ms, "ms")).toBe(web.amountWords(ms, "ms"));
  expect(qt.amountWords(339.6, "pt")).toBe(web.amountWords(339.6, "pt"));
  for (const ms of [0, 29_000, 60_000, minutes(59), minutes(60), minutes(65), minutes(1_445)])
    expect(qt.usedWords(ms)).toBe(web.usedWords(ms));
  for (const at of [
    NOW,
    new Date(2026, 0, 1, 0, 5).getTime(),
    new Date(2026, 5, 9, 12, 0).getTime(),
  ])
    expect(qt.timeWords(at)).toBe(web.timeWords(at).replace(/ /g, " "));
  for (const rate of [0, 0.04, 0.095, 0.5, 9.94, 9.95, 41.2])
    expect(qt.rateWords(rate)).toBe(web.rateWords(rate));
  for (const name of ["held", "frozen", "usage: this chat (left)", "a click that did nothing"])
    expect(qt.kindWords(name)).toBe(web.kindWords(name));
  for (const device of [
    "iphone",
    "ipad-pro",
    "omp-desktop-qt",
    "desktop-webkit",
    "browser-gecko",
    "vscode",
  ])
    expect(qt.deviceWords(device)).toBe(web.deviceWords(device));
  for (const at of [-1_234, -20, 0, 49, 50, 2_900]) expect(qt.stepTime(at)).toBe(web.stepTime(at));
  for (const version of [
    { app: "0.2.147", server: "0.3.1" },
    { app: "index-CUqolVrb.js", server: "0.3.1" },
    { app: "index-CUqolVrb.js", server: null },
  ])
    expect(qt.versionWords(version)).toBe(web.versionWords(version));
});

test("as many days are written under the graph as stand side by side, the chosen one always", () => {
  const bars = Array.from({ length: 14 }, (_, at) => ({ key: `d${at}` }));
  const named = (width: number, chosen: string | null): number[] => {
    const which = qt.labelledBars(bars, chosen, qt.labelEvery(width, bars.length));
    return bars.flatMap((bar, at) => (which.includes(bar.key) ? [at] : []));
  };
  expect(named(600, null)).toHaveLength(14);
  expect(named(350, null)).toEqual([1, 3, 5, 7, 9, 11, 13]);
  expect(named(200, null)).toEqual([1, 4, 7, 10, 13]);
  // It stands in place of those it would run into.
  expect(named(350, "d8")).toEqual([1, 3, 5, 8, 11, 13]);
  expect(named(350, "d12")).toEqual([1, 3, 5, 7, 9, 12]);
  for (let width = 120; width <= 900; width += 13)
    for (const chosen of [null, ...bars.map(({ key }) => key)]) {
      const at = named(width, chosen);
      const apart = at.slice(1).map((one, before) => one - (at[before] ?? 0));
      expect(Math.min(...apart) * (width / bars.length)).toBeGreaterThanOrEqual(39.9);
    }
});

test("each step of a recording in words", () => {
  const steps = [
    { at: 0, what: "ping", took: 340 },
    { at: 0, what: "waiting for ping", took: 9_000 },
    { at: 0, what: "ping lost" },
    { at: 0, what: "answer A1.sessionFileStore.readEntryWindows", took: 2_100, kb: 61.2, ms: 40 },
    { at: 0, what: "answer A1.usageLimitStore.read", took: 90, kb: 0.4, ms: 3 },
    { at: 0, what: "answer A9.unknown.thing", took: 90 },
    { at: 0, what: "waiting for A0.chatSession.open", took: 4_000 },
    { at: 0, what: "news A0.chatSession", kb: 12, times: 4, ms: 9 },
    { at: 0, what: "click Usage", times: 2 },
    { at: 0, what: "screen dashboard" },
    { at: 0, what: "key Ctrl+K" },
    { at: 0, what: "link lost" },
    { at: 0, what: "scrolls", times: 1 },
    { at: 0, what: "drew rows", n: 14, ms: 22 },
    { at: 0, what: "drew chat list", ms: 97 },
    { at: 0, what: "drew Workbench", times: 2 },
    { at: 0, what: "answer subscribe A0.todos.changed", took: 370 },
    { at: 0, what: "answer unsubscribe A1.draftStore.changed", took: 290 },
    { at: 0, what: "something new", n: 0 },
  ];
  for (const step of steps) expect(qt.stepWords(step)).toBe(web.stepWords(step));
});

test("why one came, in words", () => {
  for (const why of [
    "nothing recorded near it",
    "as drew chat, drew chat, drew message box",
    "as newest messages landed (48), older messages landed (585), screen Chat + chats",
    "as link open, link reconnecting, news A0.chatSession.event:message_update",
    "as link lost, link open",
    "waited on A0.app.appUpdates while a ping beside it took 291 ms",
    "no ping beside it; waited on A0.chatSession.setEventOptions",
    "the link was down 4.0 s; a ping beside it took 1.9 s, 2 of 3 pings lost; waited on A1.sessionFileStore.readEntryWindow (31 KB) (relay tok)",
    "waited on the link while a ping beside it took 90 ms",
    "only reading A1.sessionFileStore.listSubagents 2 ms, reading A0.chatSession.usageQueue 1 ms recorded",
    "the app was held: drew transcript 204 ms, worked out rows 148 ms, drew rows 121 ms",
    "waited on unsubscribe A1.draftStore.changed while a ping beside it took 287 ms",
    "text",
  ])
    expect(qt.whyWords(why)).toBe(web.whyWords(why));
});

test("a call's name, whatever the port", () => {
  for (const call of [
    "A0.todos.list",
    "A1.sessionFileStore.listSessions",
    "A1.usageLimitStore.read",
    "A9.x",
  ])
    expect(qt.asked(call)).toBe(web.asked(call));
});
