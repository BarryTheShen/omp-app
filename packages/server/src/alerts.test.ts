import { describe, expect, test } from "bun:test";
import { type Alert, AlertWatch, alertText } from "./alerts";

function watch() {
  let now = 0;
  const logged: Alert[] = [];
  const told: string[] = [];
  const alarm = new AlertWatch({
    now: () => now,
    logged: (alert) => logged.push(alert),
    told: (alert, since) => told.push(alertText(alert, since)),
  });
  return { alarm, logged, told, later: (ms: number) => (now += ms) };
}

const call = (kind: string, ms: number, n = 1) => ({ kind, n, totalMs: ms * n, maxMs: ms });

describe("the slow-load and lost-send alarm", () => {
  test("one call over 5 s is told once an hour; the rest of that hour is only logged, then counted", () => {
    const { alarm, logged, told, later } = watch();
    alarm.calls("browser-gecko", [call("A0.threads.list", 7_200)]);
    later(60_000);
    alarm.calls("iphone", [call("A0.threads.list", 9_000)]);
    later(60 * 60_000);
    alarm.calls("browser-gecko", [call("A0.threads.list", 6_000)]);
    expect(logged).toHaveLength(3);
    expect(told).toEqual([
      "Slow: A0.threads.list took 7.2 s on browser-gecko.",
      "Slow: A0.threads.list took 6.0 s on browser-gecko. 1 more of this kind were only logged in the last hour (the log's `alert` lines).",
    ]);
  });

  test("an average over 2 s across 5 calls in 10 minutes is told; fewer calls, or older ones, are not", () => {
    const { alarm, told, later } = watch();
    alarm.calls("server", [call("A1.sessionFileStore.readEntryWindow", 3_000, 4)]);
    expect(told).toEqual([]);
    later(11 * 60_000);
    // The four above are past the window: these two alone are too few.
    alarm.calls("server", [call("A1.sessionFileStore.readEntryWindow", 3_000, 2)]);
    expect(told).toEqual([]);
    alarm.calls("server", [call("A1.sessionFileStore.readEntryWindow", 2_500, 3)]);
    expect(told).toEqual([
      "Slow on average: A1.sessionFileStore.readEntryWindow averaged 2.7 s over its last 5 calls on the server itself (worst 3.0 s).",
    ]);
  });

  test("fast calls and calls that wait by design raise nothing", () => {
    const { alarm, logged } = watch();
    alarm.calls("browser-gecko", [
      call("A0.threads.read", 400, 50),
      call("A0.chatSession.request:bash", 90_000),
      call("A0.chatSession.request:compact", 40_000, 6),
    ]);
    expect(logged).toEqual([]);
  });

  test("a send shown after 10 s is told once an hour; every lost send is told", () => {
    const { alarm, told } = watch();
    alarm.sends("browser-gecko", [
      { kind: "chat message", ms: 4_000 },
      { kind: "chat message", ms: 14_000 },
      { kind: "chat message", ms: 18_000 },
      { kind: "Workbench reply", ms: null },
      { kind: "Workbench reply", ms: null },
    ]);
    expect(told).toEqual([
      "Send slow to show: a chat message took 14 s to appear on browser-gecko.",
      "Send never showed: a Workbench reply sent on browser-gecko did not appear within its wait.",
      "Send never showed: a Workbench reply sent on browser-gecko did not appear within its wait.",
    ]);
  });
});
