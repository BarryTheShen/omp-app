import { describe, expect, test } from "bun:test";
import { CallTimes, type TimesReportBody } from "./times";

function setup(answer: () => Promise<unknown> = () => Promise.resolve(null)) {
  let now = 0;
  const timers: { at: number; run: () => void; id: number }[] = [];
  let next = 0;
  const sent: TimesReportBody[] = [];
  const times = new CallTimes(
    "browser-gecko",
    (report) => {
      sent.push(report);
      return answer();
    },
    {
      setTimeout: (run, ms) => {
        next += 1;
        timers.push({ at: now + ms, run, id: next });
        return next;
      },
      clearTimeout: (id) => {
        const at = timers.findIndex((one) => one.id === id);
        if (at >= 0) timers.splice(at, 1);
      },
    },
    () => now,
  );
  const pass = async (ms: number) => {
    now += ms;
    for (const timer of timers.filter((one) => one.at <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.run();
    }
    await Promise.resolve();
    await Promise.resolve();
  };
  return { times, sent, pass };
}

describe("a device's call and send times", () => {
  test("ordinary calls go with the minute's report, summed by kind", async () => {
    const { times, sent, pass } = setup();
    times.call("A0.threads.read", 200);
    times.call("A0.threads.read", 600);
    times.call("A0.todos.list", 50);
    await pass(30_000);
    expect(sent).toEqual([]);
    await pass(30_000);
    expect(sent).toEqual([
      {
        device: "browser-gecko",
        calls: [
          { kind: "A0.threads.read", n: 2, totalMs: 800, maxMs: 600 },
          { kind: "A0.todos.list", n: 1, totalMs: 50, maxMs: 50 },
        ],
        sends: [],
      },
    ]);
  });

  test("a call over 5 s, or a send, is reported within a second", async () => {
    const { times, sent, pass } = setup();
    times.call("A0.threads.list", 100);
    times.call("A1.sessionFileStore.readEntryWindow", 19_853);
    await pass(1_000);
    expect(sent[0]?.calls.map((one) => one.kind)).toEqual([
      "A0.threads.list",
      "A1.sessionFileStore.readEntryWindow",
    ]);
    times.send("chat message", null);
    await pass(1_000);
    expect(sent[1]?.sends).toEqual([{ kind: "chat message", ms: null }]);
  });

  test("a server that has no such report is not asked again", async () => {
    const { times, sent, pass } = setup(() =>
      Promise.reject({
        appError: { code: "not_found", message: "Unknown method A0.app.reportTimes" },
      }),
    );
    times.send("chat message", 12_000);
    await pass(1_000);
    times.send("chat message", 13_000);
    times.call("A0.threads.list", 9_000);
    await pass(120_000);
    expect(sent).toHaveLength(1);
  });
});
