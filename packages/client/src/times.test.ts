import { describe, expect, test } from "bun:test";
import { CallTimes, type EventsReportBody, type TimesReportBody } from "./times";

function setup(
  answer: () => Promise<unknown> = () => Promise.resolve(null),
  answerEvents: () => Promise<unknown> = () => Promise.resolve(null),
) {
  let now = 0;
  const timers: { at: number; run: () => void; id: number }[] = [];
  let next = 0;
  const sent: TimesReportBody[] = [];
  const sentEvents: EventsReportBody[] = [];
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
    (report) => {
      sentEvents.push(report);
      return answerEvents();
    },
  );
  // Time passing as it does on a running device: each timer at its own moment, in order.
  const pass = async (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((one) => one.at <= until).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      timers.splice(timers.indexOf(due), 1);
      now = Math.max(now, due.at);
      due.run();
    }
    now = until;
    await Promise.resolve();
    await Promise.resolve();
  };
  // A device asleep: its clock goes on, its timers do not run until it wakes.
  const sleep = (ms: number) => {
    now += ms;
  };
  return { times, sent, sentEvents, pass, sleep };
}

describe("a device's smoothness events", () => {
  test("go with the minute's report, a freeze within a second; one across a sleep is dropped; 60 a minute at most", async () => {
    const { times, sentEvents, pass, sleep } = setup();
    times.event({ type: "scroll", frames: 40, worstMs: 180, slowFrames: 3 });
    await pass(2_000);
    expect(sentEvents).toEqual([]);
    times.event({ type: "freeze", ms: 2_500, where: "chat open" });
    await pass(1_000);
    expect(sentEvents.flatMap((one) => one.events.map((event) => event.type))).toEqual([
      "scroll",
      "freeze",
    ]);
    await pass(10_000);
    sleep(3_600_000);
    // Awake again for a few seconds: a spike timed from before the sleep is none.
    await pass(6_000);
    times.event({ type: "hitch", ms: 3_600_000 + 500 });
    for (let index = 0; index < 70; index++) times.event({ type: "hitch", ms: 300 });
    await pass(60_000);
    const later = sentEvents.slice(1).flatMap((one) => one.events);
    expect(later.length).toBe(60);
    expect(later.every((event) => event.ms === 300)).toBe(true);
  });

  test("a server that does not know them stops the events only; call times go on", async () => {
    const { times, sent, sentEvents, pass } = setup(
      () => Promise.resolve(null),
      () =>
        Promise.reject({
          appError: { code: "not_found", message: "Unknown method A0.app.reportEvents" },
        }),
    );
    times.event({ type: "crash", name: "ended" });
    times.call("A0.threads.list", 6_000);
    await pass(1_000);
    expect(sentEvents.length).toBe(1);
    times.event({ type: "crash", name: "again" });
    times.call("A0.threads.list", 7_000);
    await pass(60_000);
    expect(sentEvents.length).toBe(1);
    expect(sent.flatMap((one) => one.calls.map((call) => call.maxMs))).toEqual([6_000, 7_000]);
  });
});

describe("a device's call and send times", () => {
  test("a call that waited through the device's sleep is not counted; a slow one while awake is", async () => {
    const { times, sent, pass, sleep } = setup();
    await pass(10_000);
    sleep(11 * 3_600_000);
    // Answered as the device wakes, before its next tick: 11 h counted from before the sleep.
    times.call("A0.chatSession.request:get_state", 11 * 3_600_000 + 2_000);
    await pass(60_000);
    // A slow call a minute after waking: counted.
    times.call("A0.chatSession.request:get_state", 9_000);
    await pass(60_000);
    const calls = sent.flatMap((report) => report.calls);
    expect(calls.map((call) => call.maxMs)).toEqual([9_000]);
  });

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
