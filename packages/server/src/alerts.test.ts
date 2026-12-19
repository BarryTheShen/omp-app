import { describe, expect, test } from "bun:test";
import { type Alert, AlertReport, AlertWatch, alertText } from "./alerts";

function watch() {
  let now = 0;
  const logged: Alert[] = [];
  const alarm = new AlertWatch({ now: () => now, logged: (alert) => logged.push(alert) });
  return { alarm, logged, later: (ms: number) => (now += ms), said: () => logged.map(alertText) };
}

const call = (kind: string, ms: number, n = 1) => ({ kind, n, totalMs: ms * n, maxMs: ms });

describe("the slow-load and lost-send alarm", () => {
  test("every call over 5 s is an alert", () => {
    const { alarm, said, later } = watch();
    alarm.calls("browser-gecko", [call("A0.threads.list", 7_200)]);
    later(60_000);
    alarm.calls("iphone", [call("A0.threads.list", 9_000)]);
    expect(said()).toEqual([
      "Slow: A0.threads.list took 7.2 s on browser-gecko.",
      "Slow: A0.threads.list took 9.0 s on iphone.",
    ]);
  });

  test("an average over 2 s across 5 calls in 10 minutes is an alert; fewer calls, or older ones, are not", () => {
    const { alarm, said, later } = watch();
    alarm.calls("server", [call("A1.sessionFileStore.readEntryWindow", 3_000, 4)]);
    expect(said()).toEqual([]);
    later(11 * 60_000);
    // The four above are past the window: these two alone are too few.
    alarm.calls("server", [call("A1.sessionFileStore.readEntryWindow", 3_000, 2)]);
    expect(said()).toEqual([]);
    alarm.calls("server", [call("A1.sessionFileStore.readEntryWindow", 2_500, 3)]);
    expect(said()).toEqual([
      "Slow on average: A1.sessionFileStore.readEntryWindow averaged 2.7 s over its last 5 calls on the server itself (worst 3.0 s).",
    ]);
  });

  test("fast calls, link checks and calls that wait by design raise nothing", () => {
    const { alarm, logged } = watch();
    alarm.calls("browser-gecko", [
      call("A0.threads.read", 400, 50),
      call("A0.chatSession.request:bash", 90_000),
      call("A0.chatSession.request:compact", 40_000, 6),
      call("A0.app.health", 15_000, 6),
    ]);
    expect(logged).toEqual([]);
  });

  test("a chat open past 10 s names its slowest step; one that waited before it began is timed from its first step", () => {
    const { alarm, said } = watch();
    alarm.opened(
      "desktop-webkit",
      {
        kept_window_ms: 844,
        file_window_ms: 10_219,
        open_ms: 10_224,
        event_options_ms: 72_977,
        live_ms: 75_392,
      },
      false,
    );
    alarm.opened("browser-gecko", { kept_window_ms: 300, open_ms: 2_000, live_ms: 4_000 }, false);
    // A pane made hours before its open (the laptop asleep): 7.4 s from its first step, no alert.
    alarm.opened(
      "desktop-webkit",
      { kept_window_ms: 8_942_408, file_window_ms: 8_947_845, live_ms: 8_949_829 },
      false,
    );
    alarm.opened("iphone", { open_ms: 9_000, file_window_ms: 11_000, waited_ms: 120_000 }, true);
    expect(said()).toEqual([
      "Slow chat open: 75 s until live on desktop-webkit; the slowest step was event_options (63 s).",
      "Chat open stuck: not live after 120 s on iphone; the last step it reached was file_window.",
    ]);
  });

  test("a send shown after 10 s, and one never shown, are alerts", () => {
    const { alarm, said } = watch();
    alarm.sends("browser-gecko", [
      { kind: "chat message", ms: 4_000 },
      { kind: "chat message", ms: 14_000 },
      { kind: "workbench reply", ms: null },
    ]);
    expect(said()).toEqual([
      "Send slow to show: a chat message took 14 s to appear on browser-gecko.",
      "Send never showed: a workbench reply sent on browser-gecko did not appear within its wait.",
    ]);
  });
});

describe("the 2-hour report", () => {
  test("one text for a stretch: lost and stuck first, then slow ones by device, worst first; nothing new, no report", () => {
    const report = new AlertReport();
    for (const [kind, ms] of [
      ["A0.chatSession.uiState", 14_000],
      ["A0.threads.readOpen", 14_100],
      ["A0.chatSession.request:get_state", 16_000],
      ["A0.chatSession.request:get_state", 9_000],
    ] as const)
      report.add({ type: "slow_one", kind, device: "desktop-webkit", ms });
    report.add({ type: "send_lost", kind: "chat message", device: "iphone" });
    report.add({ type: "send_lost", kind: "chat message", device: "iphone" });
    report.add({ type: "slow_one", kind: "A0.todos.list", device: "server", ms: 6_000 });
    expect(report.take(2 * 3_600_000)).toBe(
      [
        "Slow-load report, last 2 h (7 alerts; each is an `alert` line in the server log):",
        "- Send never showed: a chat message sent on iphone did not appear within its wait. (×2)",
        "- desktop-webkit: 4 slow (3 kinds; worst A0.chatSession.request:get_state 16 s, A0.threads.readOpen 14 s, A0.chatSession.uiState 14 s).",
        "- the server itself: 1 slow (1 kinds; worst A0.todos.list 6.0 s).",
      ].join("\n"),
    );
    expect(report.take(2 * 3_600_000)).toBeNull();
  });
});
