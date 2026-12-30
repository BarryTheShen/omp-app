import { describe, expect, test } from "bun:test";
import { CallTimes, type EventsReportBody, type TimesReportBody } from "./times";

function setup(
  answer: () => Promise<unknown> = () => Promise.resolve(null),
  answerEvents: () => Promise<unknown> = () => Promise.resolve(null),
  takesMoments = true,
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
    {
      app: "2258+e3a9fbf2",
      send: (report) => {
        sentEvents.push(report);
        return answerEvents();
      },
      takesMoments: () => Promise.resolve(takesMoments),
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
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  };
  // A device asleep: its clock goes on, its timers do not run until it wakes.
  const sleep = (ms: number) => {
    now += ms;
  };
  return { times, sent, sentEvents, pass, sleep };
}

describe("a device's smoothness events", () => {
  test("a server that does not know what does not fit on a screen still gets the rest of the minute", async () => {
    const { times, sentEvents, pass } = setup();
    times.event({ type: "scroll", frames: 40, worstMs: 180, slowFrames: 3 });
    times.event({ type: "misfit", name: "cut: composer › button", px: 12 });
    times.used(5_000);
    await pass(60_000);
    expect(sentEvents.map((one) => [one.events.map((event) => event.type), one.useMs])).toEqual([
      [["scroll"], 5_000],
      [["misfit"], 0],
    ]);
  });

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
    times.used(1_000);
    times.call("A0.threads.list", 7_000);
    await pass(60_000);
    expect(sentEvents.length).toBe(1);
    expect(sent.flatMap((one) => one.calls.map((call) => call.maxMs))).toEqual([6_000, 7_000]);
  });
});

describe("what a device tells of its use", () => {
  const wait = (steps: number) => ({
    type: "wait" as const,
    name: "chat: older messages",
    ms: 3_000,
    at: 1,
    chat: "01a1",
    steps: Array.from({ length: steps }, (_, at) => ({ at, what: "tap" })),
  });

  test("goes in one request a minute: moments with their recording, use time, the app's version, traces", async () => {
    const { times, sentEvents, pass } = setup();
    const trace = { marks: { live_ms: 900 }, gaps: [], supported: ["chat-open", "native"] };
    for (let second = 0; second < 30; second++) {
      times.used(1_000);
      await pass(1_000);
    }
    times.trace(trace);
    times.event(wait(2));
    await pass(30_000);
    expect(sentEvents).toEqual([
      {
        device: "browser-gecko",
        app: "2258+e3a9fbf2",
        useMs: 30_000,
        events: [wait(2)],
        traces: [trace],
      },
    ]);
    // Nothing used, nothing noticed: no request.
    await pass(300_000);
    expect(sentEvents.length).toBe(1);
  });

  test("goes at once as the app leaves the front; a wait that spans the time away is none", async () => {
    const { times, sent, sentEvents, pass } = setup();
    times.used(5_000);
    times.call("A0.threads.list", 400);
    times.inFront(false);
    await pass(0);
    expect(sentEvents.map((one) => one.useMs)).toEqual([5_000]);
    expect(sent.length).toBe(1);
    await pass(8_000);
    times.inFront(true);
    // Shorter than the sleeps the clock shows by itself: the app says when it was away.
    times.event({ type: "wait", name: "jobs: list", ms: 9_000 });
    times.call("A0.threads.list", 9_000);
    await pass(2_000);
    times.event({ type: "wait", name: "jobs: list", ms: 1_500 });
    await pass(60_000);
    expect(sentEvents.slice(1).flatMap((one) => one.events.map((event) => event.ms))).toEqual([
      1_500,
    ]);
    expect(sent.length).toBe(1);
  });

  test("a very bad minute's later moments go without their recording, which would fill the link", async () => {
    const { times, sentEvents, pass } = setup();
    for (let n = 0; n < 12; n++) times.event(wait(40));
    await pass(60_000);
    const steps = sentEvents.flatMap((one) => one.events.map((event) => event.steps?.length));
    expect(steps).toEqual([...Array(10).fill(40), undefined, undefined]);
  });

  test("a report the link lost goes again with the next one; one the server refused does not", async () => {
    const failure = { appError: { code: "unavailable", message: "closed", retryable: true } };
    let answers = 0;
    const { times, sentEvents, pass } = setup(undefined, () => {
      answers += 1;
      return answers === 1 ? Promise.reject(failure) : Promise.resolve(null);
    });
    const slow = { type: "wait", name: "chat: newest", ms: 9_000, at: 1 } as const;
    const next = { type: "wait", name: "chat: newest", ms: 1_200, at: 2 } as const;
    const trace = { marks: { live_ms: 9_000 }, gaps: [], supported: ["chat-open"] };
    times.event(slow);
    times.trace(trace);
    times.used(5_000);
    await pass(60_000);
    times.event(next);
    times.used(1_000);
    await pass(60_000);
    expect(sentEvents.map((report) => [report.events, report.traces, report.useMs])).toEqual([
      [[slow], [trace], 5_000],
      [[slow, next], [trace], 6_000],
    ]);
    await pass(600_000);
    expect(sentEvents).toHaveLength(2);

    const refused = setup(undefined, () =>
      Promise.reject({ appError: { code: "invalid_args", message: "no", retryable: false } }),
    );
    refused.times.event(slow);
    await refused.pass(600_000);
    expect(refused.sentEvents).toHaveLength(1);
  });

  test("a link that keeps losing the reports leaves the newest five minutes of them", async () => {
    const failure = { appError: { code: "unavailable", message: "closed", retryable: true } };
    let down = true;
    const { times, sentEvents, pass } = setup(undefined, () =>
      down ? Promise.reject(failure) : Promise.resolve(null),
    );
    for (let minute = 0; minute < 12; minute += 1) {
      for (let one = 0; one < 60; one += 1)
        times.event({ type: "wait", name: "list", ms: 2_000, at: minute * 60 + one });
      await pass(60_000);
    }
    down = false;
    sentEvents.length = 0;
    await pass(600_000);
    const told = sentEvents.flatMap((report) => report.events.map((event) => event.at));
    expect(sentEvents.every((report) => report.events.length <= 60)).toBe(true);
    expect(told).toEqual(Array.from({ length: 300 }, (_, one) => 7 * 60 + one));
  });

  test("a server from before the recordings gets its events as it knows them, and nothing it would refuse", async () => {
    const { times, sentEvents, pass } = setup(undefined, undefined, false);
    times.used(60_000);
    times.event(wait(3));
    times.event({ type: "jump", name: "the text", px: 300 });
    await pass(60_000);
    expect(sentEvents).toEqual([
      {
        device: "browser-gecko",
        events: [{ type: "wait", name: "chat: older messages", ms: 3_000 }],
      },
    ]);
    times.used(60_000);
    await pass(60_000);
    expect(sentEvents.length).toBe(1);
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

  test("slow calls and lost sends wait for the minute's report too: one request, not one each", async () => {
    const { times, sent, pass } = setup();
    times.call("A0.threads.list", 100);
    times.call("A1.sessionFileStore.readEntryWindow", 19_853);
    await pass(10_000);
    times.send("chat message", null);
    await pass(49_000);
    expect(sent).toEqual([]);
    await pass(1_000);
    expect(sent.length).toBe(1);
    expect(sent[0]?.calls.map((one) => one.kind)).toEqual([
      "A0.threads.list",
      "A1.sessionFileStore.readEntryWindow",
    ]);
    expect(sent[0]?.sends).toEqual([{ kind: "chat message", ms: null }]);
  });

  test("a server that has no such report is not asked again", async () => {
    const { times, sent, pass } = setup(() =>
      Promise.reject({
        appError: { code: "not_found", message: "Unknown method A0.app.reportTimes" },
      }),
    );
    times.send("chat message", 12_000);
    await pass(60_000);
    times.send("chat message", 13_000);
    times.call("A0.threads.list", 9_000);
    await pass(120_000);
    expect(sent).toHaveLength(1);
  });
});
