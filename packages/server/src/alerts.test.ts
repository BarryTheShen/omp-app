import { describe, expect, test } from "bun:test";
import { type Alert, AlertReport, AlertWatch, alertText, probeEvents, probeTraces } from "./alerts";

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

  test("a lost link is told with why, how long nothing came, the close code and how long it was down; after being away, the time to be back", () => {
    const { alarm, said } = watch();
    alarm.linked("desktop-webkit", "no-answer", {
      outage_ms: 4_820,
      quiet_ms: 33_050,
      waited_ms: 29_310,
    });
    alarm.linked("browser-gecko", "closed", { outage_ms: 2_100, close_code: 1006 });
    // Asleep for 11 hours: the drop is the 5.7 s it took to be back, not the night.
    alarm.linked("desktop-webkit", "away", {
      outage_ms: 40_691_774,
      to_welcome_ms: 5_705,
      quiet_ms: 40_691_774,
    });
    expect(said()).toEqual([
      "Connection dropped on desktop-webkit (no-answer, nothing came for 33 s): down 4.8 s.",
      "Connection dropped on browser-gecko (closed, code 1006): down 2.1 s.",
      "Back from away on desktop-webkit: 5.7 s to reconnect.",
    ]);
  });

  test("a chat open with the link down says for how long", () => {
    const { alarm, said } = watch();
    alarm.opened("iphone", { open_ms: 2_000, live_ms: 23_000, offline_ms: 18_000 }, false);
    alarm.opened("desktop-webkit", { waited_ms: 30_000, offline_ms: 30_000 }, true);
    expect(said()).toEqual([
      "Slow chat open: 23 s until live on iphone; the slowest step was live (21 s); the link was down 18 s of it.",
      "Chat open stuck: not live after 30 s on desktop-webkit; the last step it reached was nothing; the link was down 30 s of it.",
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

describe("smoothness: lag spikes, freezes, scrolls, typing, clicks, crashes", () => {
  test("a spike past 200 ms names what was going on; past 2 s it is a freeze with where it stuck; less is nothing", () => {
    const { alarm, said } = watch();
    alarm.events("omp-desktop", [
      { type: "hitch", ms: 150, doing: { scroll: 3 } },
      { type: "hitch", ms: 640, doing: { "thread-update": 2, scroll: 5 } },
      { type: "hitch", ms: 380 },
      {
        type: "freeze",
        ms: 2_100,
        where: ["libQt6Gui QTextEngine::shapeText", "libQt6Quick QQuickTextEdit::updateSize"],
      },
      { type: "hitch", ms: 3_967, doing: { "thread-update": 1 } },
    ]);
    expect(said()).toEqual([
      "Lag spike: held 0.6 s on omp-desktop during scroll ×5, thread-update ×2.",
      "Lag spike: held 0.4 s on omp-desktop.",
      "Freeze: held 2.1 s on omp-desktop, at libQt6Gui QTextEngine::shapeText < libQt6Quick QQuickTextEdit::updateSize.",
      "Freeze: held 4.0 s on omp-desktop, during thread-update ×1.",
    ]);
  });

  test("rough scrolls, slow typing, rage and dead clicks, crashes and page errors; smooth ones raise nothing", () => {
    const { alarm, said } = watch();
    alarm.events("iphone", [
      { type: "scroll", frames: 60, worstMs: 17, slowFrames: 0 },
      { type: "scroll", frames: 40, worstMs: 180, slowFrames: 3 },
      { type: "scroll", frames: 20, worstMs: 50, slowFrames: 8 },
      { type: "typing", keys: 30, worstMs: 40, meanMs: 12 },
      { type: "typing", keys: 12, worstMs: 420, meanMs: 90 },
      { type: "rage-click", name: "Workbench" },
      { type: "dead-click", name: "Send" },
      { type: "crash", name: "The app ended unexpectedly while in front" },
    ]);
    alarm.clientError("/", "Refused: api_key=hunter2hunter2 at https://example.com");
    alarm.clientError("/", "TypeError: x is undefined\n  at foo");
    alarm.clientError(
      "ios-app",
      "The app ended unexpectedly while in front (a crash in native code)",
    );
    expect(said()).toEqual([
      "Rough scroll on iphone: frames up to 180 ms apart, 3 of 40 over 33 ms.",
      "Rough scroll on iphone: frames up to 50 ms apart, 8 of 20 over 33 ms.",
      "Slow typing on iphone: a key took up to 420 ms to show (mean 90 ms, 12 keys).",
      "Rage click on iphone on Workbench.",
      "Dead click on iphone on Send: nothing changed.",
      "Crash on iphone: The app ended unexpectedly while in front",
      "Page error on /: Refused: api_key=[redacted] at https://example.com",
      "Page error on /: TypeError: x is undefined",
      "Crash on ios-app: The app ended unexpectedly while in front (a crash in native code)",
    ]);
  });

  test("the desktop app's probe lines are its events; a freeze is counted once, not again at 10 s or when it ends", () => {
    const log = [
      '2026-12-20T09:02:22.464 info [omp.probe] stall {"atMs":340942,"doing":{"thread-update":2},"ms":3967}',
      '2026-12-20T09:02:23.001 info [omp.probe] click {"kind":"Rectangle","name":"pane-frame","x":1,"y":2}',
      '2026-12-20T09:03:33.000 info [omp.probe] freeze {"ms":2010,"where":["libQt6Qml.so.6 QQmlObjectCreator::create"]}',
      '2026-12-20T09:03:41.000 info [omp.probe] freeze {"again":true,"ms":10020,"where":["libQt6Gui.so.6 QTextEngine::shapeText"]}',
      '2026-12-20T09:03:45.000 info [omp.probe] stall {"atMs":1,"doing":{},"ms":14000,"told":true}',
      '2026-12-20T09:03:50.000 info [omp.probe] scroll {"frames":95,"ms":1085,"slowFrames":0,"worstMs":17}',
      '2026-12-20T09:03:55.000 info [omp.probe] rage-click {"doing":{"click":3},"name":"Send"}',
    ].join("\n");
    expect(
      probeEvents(log).map((event) => [event.type, event.ms ?? event.name ?? event.frames]),
    ).toEqual([
      ["hitch", 3967],
      ["freeze", 2010],
      ["scroll", 1085],
      ["rage-click", "Send"],
    ]);
  });

  test("the desktop app's lost links and chat opens are alerts as the pages' traces are", () => {
    const log = [
      '2026-12-20T09:10:00.000 info [omp.probe] connected {"ms":5200}',
      '2026-12-20T09:10:00.001 info [omp.probe] link {"cause":"no-answer","outage_ms":4820,"to_welcome_ms":4820,"quiet_ms":33050}',
      '2026-12-20T09:11:00.000 info [omp.probe] chat-open {"open_ms":1200,"file_window_ms":1300,"state_ms":14100,"live_ms":14200,"new_chat":0}',
      '2026-12-20T09:13:00.000 info [omp.probe] chat-open-stuck {"open_ms":900,"waited_ms":120000,"new_chat":0}',
      '2026-12-20T09:20:00.000 info [omp.probe] link {"cause":"away","outage_ms":3100,"to_welcome_ms":3100}',
    ].join("\n");
    const { alarm, said } = watch();
    const { links, opens } = probeTraces(log);
    for (const link of links) alarm.linked("omp-desktop", link.cause, link.marks);
    for (const open of opens) alarm.opened("omp-desktop", open.marks, open.stuck);
    expect(said()).toEqual([
      "Connection dropped on omp-desktop (no-answer, nothing came for 33 s): down 4.8 s.",
      "Back from away on omp-desktop: 3.1 s to reconnect.",
      "Slow chat open: 14 s until live on omp-desktop; the slowest step was state (13 s).",
      "Chat open stuck: not live after 120 s on omp-desktop; the last step it reached was open.",
    ]);
  });
});

describe("visible waits", () => {
  test("a wait past 1 s is an alert, a left one too; the report groups them per device by what waited", () => {
    const { alarm, logged, said } = watch();
    alarm.events("iphone", [
      { type: "wait", name: "usage: this chat", ms: 8_200 },
      { type: "wait", name: "usage: this chat", ms: 12_000 },
      { type: "wait", name: "usage: this chat", ms: 400 },
      { type: "wait", name: "jobs: list (left)", ms: 20_000 },
    ]);
    expect(said()).toEqual([
      "Waited 8.2 s for usage: this chat on iphone.",
      "Waited 12 s for usage: this chat on iphone.",
      "Waited 20 s for jobs: list (left) on iphone.",
    ]);
    const report = new AlertReport();
    for (const alert of logged) report.add(alert);
    expect(report.take(3_600_000)?.split("\n")[1]).toBe(
      "- iphone waits: usage: this chat ×2 (median 12 s, worst 12 s); jobs: list (left) ×1 (median 20 s, worst 20 s).",
    );
  });
});

describe("the hourly report", () => {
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
    expect(report.take(3_600_000)).toBe(
      [
        "Slow-load report, last 1 h (7 alerts; each is an `alert` line in the server log):",
        "- Send never showed: a chat message sent on iphone did not appear within its wait. (×2)",
        "- desktop-webkit: 4 slow (3 kinds; worst A0.chatSession.request:get_state 16 s, A0.threads.readOpen 14 s, A0.chatSession.uiState 14 s).",
        "- the server itself: 1 slow (1 kind; worst A0.todos.list 6.0 s).",
      ].join("\n"),
    );
    expect(report.take(3_600_000)).toBeNull();
  });

  test("every timed chat open, fast ones too, is told per device: on screen and live, median and 90 %, kept copies", () => {
    const report = new AlertReport();
    const alarm = new AlertWatch({
      logged: (alert) => report.add(alert),
      timed: (device, open) => report.opened(device, open),
    });
    for (let i = 0; i < 9; i++)
      alarm.opened(
        "iphone",
        { kept_window_ms: 5, drawn_ms: 100 + i * 20, live_ms: 900 + i * 100 },
        false,
      );
    // A pane made long before its open began is timed from its first step, as slow opens are.
    alarm.opened("iphone", { open_ms: 90_000, drawn_ms: 92_000, live_ms: 93_000 }, false);
    alarm.opened("desktop-webkit", { open_ms: 300, live_ms: 400 }, false);
    // A stuck open is told as stuck, not as a time.
    alarm.opened("desktop-webkit", { open_ms: 2_000, waited_ms: 120_000 }, true);
    expect(report.take(3_600_000)?.split("\n").slice(0, 3)).toEqual([
      "Slow-load report, last 1 h (1 alerts; each is an `alert` line in the server log):",
      "- iphone open times: 10 opens; on screen median 0.2 s, 90 % 2.0 s; live median 1.4 s, 90 % 3.0 s; 9 from a kept copy.",
      "- desktop-webkit open times: 1 open; live median 0.4 s, 90 % 0.4 s; 0 from a kept copy.",
    ]);
    alarm.opened("iphone", { drawn_ms: 60, live_ms: 300 }, false);
    expect(report.take(3_600_000)).toBe(
      [
        "Slow-load report, last 1 h (0 alerts; each is an `alert` line in the server log):",
        "- iphone open times: 1 open; on screen median 0.1 s, 90 % 0.1 s; live median 0.3 s, 90 % 0.3 s; 0 from a kept copy.",
      ].join("\n"),
    );
    expect(report.take(3_600_000)).toBeNull();
  });

  test("each device's drops and chat opens get a line of their own, before its slow calls", () => {
    const report = new AlertReport();
    for (const [ms, quietMs] of [
      [4_800, 33_000],
      [2_600, 68_000],
      [12_000, 93_000],
    ] as const)
      report.add({ type: "link_drop", kind: "no-answer", device: "desktop-webkit", ms, quietMs });
    report.add({
      type: "link_drop",
      kind: "closed",
      device: "desktop-webkit",
      ms: 1_500,
      closeCode: 1006,
    });
    report.add({ type: "link_drop", kind: "away", device: "desktop-webkit", ms: 5_700 });
    const open = { kind: "chat open", device: "native-react-native" } as const;
    report.add({
      type: "open_slow",
      ...open,
      ms: 22_772,
      step: "subscribed",
      stepMs: 16_739,
      offlineMs: 0,
    });
    report.add({
      type: "open_slow",
      ...open,
      ms: 12_000,
      step: "open",
      stepMs: 9_000,
      offlineMs: 7_000,
    });
    report.add({ type: "open_stuck", ...open, ms: 30_000, reached: "nothing", offlineMs: 30_000 });
    report.add({
      type: "slow_one",
      kind: "A0.threads.list",
      device: "native-react-native",
      ms: 6_000,
    });
    expect(report.take(3_600_000)).toBe(
      [
        "Slow-load report, last 1 h (9 alerts; each is an `alert` line in the server log):",
        "- desktop-webkit connection: 4 drops (no-answer ×3: nothing came for up to 93 s, then no answer; closed ×1: code 1006); down 21 s in all, worst 12 s; 1 back from away (slowest 5.7 s to reconnect).",
        "- native-react-native chat opens: 2 slow (worst 23 s; waited on subscribed ×1, open ×1); 1 stuck (last step reached: nothing ×1); 2 of them with the link down meanwhile.",
        "- native-react-native: 1 slow (1 kind; worst A0.threads.list 6.0 s).",
      ].join("\n"),
    );
  });

  test("each device's smoothness in one line: spikes by cause, the worst freeze and where, scrolls, typing, clicks", () => {
    const report = new AlertReport();
    for (const [kind, ms] of [
      ["thread-update", 3_967],
      ["thread-update", 2_600],
      ["scroll", 400],
      ["idle", 300],
    ] as const)
      report.add({ type: "hitch", kind, device: "omp-desktop", ms, doing: "" });
    report.add({
      type: "freeze",
      kind: "freeze",
      device: "omp-desktop",
      ms: 12_000,
      where: "at QTextEngine::shapeText",
    });
    report.add({
      type: "scroll_rough",
      kind: "scroll",
      device: "omp-desktop",
      worstMs: 180,
      frames: 40,
      slowFrames: 3,
    });
    report.add({ type: "rage_click", kind: "pane-frame", device: "omp-desktop" });
    report.add({
      type: "crash",
      kind: "the last run ended without quitting",
      device: "omp-desktop",
    });
    expect(report.take(3_600_000)).toBe(
      [
        "Slow-load report, last 1 h (8 alerts; each is an `alert` line in the server log):",
        "- Crash on omp-desktop: the last run ended without quitting",
        "- omp-desktop: 4 lag spikes (worst 4.0 s; during thread-update ×2, scroll ×1, idle ×1); 1 freezes ≥ 2 s (worst 12 s, at QTextEngine::shapeText); 1 rough scrolls (worst frame gap 180 ms); 1 rage clicks (pane-frame).",
      ].join("\n"),
    );
  });
});
