import { describe, expect, test } from "bun:test";
import { plainTerminalText as webPlain } from "../../ui/src/panels/access/ThisComputer";
import * as web from "../../ui/src/panels/access/time";
import * as qt from "../qml/access.mjs";

// The desktop app's Agent access panel says what the web app's says. The web's times follow the browser's locale and
// the desktop's are en-US, so this holds where the tests run in en-US (bun's default).

const now = Date.parse("2026-12-03T14:05:30Z");
const times = [
  "2026-12-03T00:00:00Z",
  "2026-12-03T05:07:09Z",
  "2026-12-03T11:59:59Z",
  "2026-12-03T12:00:00Z",
  "2026-12-03T17:45:01Z",
  "2026-12-03T23:59:00Z",
];

describe("times as the web panel writes them", () => {
  test("a clock time, a length, and the time left", () => {
    for (const at of times) {
      expect(qt.clock(at)).toBe(web.clock(at));
      expect(qt.clockSeconds(at)).toBe(new Date(at).toLocaleTimeString());
      expect(qt.dayAndTime(at)).toBe(new Date(at).toLocaleString());
      expect(qt.timeLeft(at, now)).toBe(web.timeLeft(at, now));
    }
    for (const minutes of [0, 1, 15, 59, 60, 61, 90, 120, 479, 480]) {
      expect(qt.lengthText(minutes)).toBe(web.lengthText(minutes));
    }
  });

  test("the switch of this computer and of a listed one", () => {
    const on = { on: true, until: "2026-12-03T15:50:00Z", sessions: 1, sudoUntil: null };
    expect(qt.stateText({ on: false }, now)).toBe("Off");
    expect(qt.stateText(on, now)).toBe(`On · ${web.timeLeft(on.until, now)} · 1 session`);
    const sudo = { ...on, sessions: 2, sudoUntil: "2026-12-03T14:30:00Z" };
    expect(qt.stateText(sudo, now)).toBe(
      `On · ${web.timeLeft(sudo.until, now)} · 2 sessions · sudo until ${web.clock(sudo.sudoUntil)}`,
    );
    const machine = (state: unknown, reviewPending: boolean, lastSeenAt: string | null) => ({
      state,
      reviewPending,
      lastSeenAt,
    });
    expect(qt.machineStateText(machine(on, false, null), now)).toBe(qt.stateText(on, now));
    expect(qt.machineStateText(machine({ on: false }, true, null), now)).toBe(
      "Off · review required on the computer",
    );
    expect(qt.machineStateText(machine({ on: false }, false, null), now)).toBe("Off · never connected");
    expect(qt.machineStateText(machine({ on: false }, false, times[1]), now)).toBe(
      `Off · last connected ${new Date(times[1]).toLocaleString()}`,
    );
  });
});

describe("what ran", () => {
  const record = (seq: number, endedAt: string | null, exitCode: number | null = 0, sudo = false) => ({
    record: {
      machineId: "m1",
      seq,
      command: "ls",
      startedAt: "2026-12-03T14:00:00Z",
      endedAt,
      exitCode,
      sudo,
    },
    threadId: "t1",
    verified: true,
  });

  test("one row per run, the finished one; the feed keeps the newest first", () => {
    const start = record(1, null);
    const end = record(1, "2026-12-03T14:00:04Z");
    expect(qt.oneRowPerRun([start, end, record(2, null)])).toEqual([end, record(2, null)]);
    expect(qt.oneRowPerRun([end, start])).toEqual([end]);
    expect(qt.feedWith([start, record(2, null)], end)).toEqual([end, record(2, null)]);
    const many = Array.from({ length: 250 }, (_, index) => record(index, null));
    expect(qt.feedWith(many, record(999, null))).toHaveLength(200);
  });

  test("the line under a command", () => {
    const at = new Date("2026-12-03T14:00:00Z").toLocaleTimeString();
    expect(qt.activityMeta(record(1, null), "laptop", undefined)).toBe(`laptop · ${at} · running`);
    expect(qt.activityMeta(record(1, "2026-12-03T14:00:04.400Z", null), undefined, "Fix it")).toBe(
      `Unknown computer · ${at} · ended with its session · 4 s · “Fix it”`,
    );
    expect(qt.activityMeta({ ...record(1, "2026-12-03T14:00:05Z", 2, true), threadId: null }, "pi", undefined)).toBe(
      `pi · ${at} · exit code 2 · 5 s · sudo allowed · not from a chat`,
    );
  });
});

describe("this computer's section", () => {
  test("a terminal's text as plain text", () => {
    const esc = String.fromCharCode(27);
    for (const text of [
      `${esc}[31mred${esc}[0m and ${esc}]0;title${String.fromCharCode(7)}done\r\n`,
      `a\rb\r\nc\td${String.fromCharCode(1)}e${String.fromCharCode(127)}`,
      `bidi \u202Ehidden\u202C and \u2066isolate\u2069`,
      `${esc}(B${esc}=cursor${esc}[2J${esc}]8;;http://x${esc}\\link${esc}]8;;${esc}\\`,
      "plain text",
    ]) {
      expect(qt.plainTerminalText(text)).toBe(webPlain(text));
    }
  });

  test("a server's address as its host", () => {
    for (const server of [
      "https://devbox.tail1234.ts.net:8443/",
      "https://DevBox.example.com",
      "http://127.0.0.1:4317",
      "https://a.example:443/x",
      "http://a.example:80",
      "https://user@a.example:8445",
    ]) {
      expect(qt.hostOf(server)).toBe(new URL(server).host);
    }
    expect(qt.hostOf("not an address")).toBe("not an address");
  });

  test("the agent sessions from the agent's events", () => {
    let told = {};
    const wrapper = (event: Record<string, unknown>, chat?: string) => ({
      type: "wrapper",
      ...(chat === undefined ? {} : { chat }),
      event,
    });
    told = qt.sessionsWith(told, wrapper({ type: "start", stream: 1, command: "ls \u202E-la", startedAt: times[4] }, "Fix it"));
    told = qt.sessionsWith(told, wrapper({ type: "output", stream: 1, text: "a\r\nb" }));
    told = qt.sessionsWith(told, wrapper({ type: "end", stream: 1, exitCode: 0 }));
    told = qt.sessionsWith(told, wrapper({ type: "start", stream: 2, command: "pwd" }));
    told = qt.sessionsWith(told, wrapper({ type: "end", stream: 2, exitCode: null }));
    told = qt.sessionsWith(told, { type: "state" });
    const list = qt.sessionsList(told);
    expect(list.map((each: { stream: number }) => each.stream)).toEqual([2, 1]);
    expect(list[1]).toEqual({
      stream: 1,
      chat: "Fix it",
      commands: [{ text: `ls -la  (${web.clock(times[4])})`, exit: "0" }],
      text: "a\nb",
    });
    expect(list[0].commands).toEqual([{ text: "pwd", exit: "?" }]);
    expect(qt.sessionTitle(list[0])).toBe("Session 2");
    expect(qt.sessionTitle(list[1])).toBe("“Fix it”, session 1");
  });

  test("the chats offered: the open one first, none twice, none with access", () => {
    const recent = [
      { threadId: "a", name: "Alpha" },
      { threadId: "b", name: "Beta" },
      { threadId: "c", name: "Gamma" },
    ];
    expect(qt.chatChoices("b", recent, ["c"])).toEqual([
      { threadId: "b", name: "Beta", label: "This chat: Beta" },
      { threadId: "a", name: "Alpha", label: "Alpha" },
    ]);
    expect(qt.chatChoices("z", recent, ["a", "b", "c"])).toEqual([
      { threadId: "z", name: "This chat", label: "This chat: the open chat" },
    ]);
    expect(qt.chatChoices(null, recent, [])).toHaveLength(3);
  });

  test("requests, shared folders and what setup did, in the panel's words", () => {
    expect(qt.folderAskText({ path: "~/code", write: true, why: "" })).toBe(
      "An agent asks to read and change the files in ~/code.",
    );
    expect(qt.folderAskText({ path: "~/notes", write: false, why: "", chat: "Fix it", server: "devbox:8443" })).toBe(
      "The chat “Fix it” on devbox:8443 asks to read the files in ~/notes.",
    );
    expect(qt.sharedText({ path: "~/a", write: true, chat: null })).toBe("Read and change, shared by you");
    expect(qt.sharedText({ path: "~/a", write: false, chat: "Fix it", server: "devbox" })).toBe(
      "Read only, asked for by “Fix it” on devbox",
    );
    expect(qt.sharedText({ path: "~/a", write: false })).toBe("Read only");
    const done = (ok: boolean, problems: string[]) => ({ title: "Setup is complete.", ok, problems, changes: [] });
    expect(qt.doneLead(done(true, []))).toBe("Setup is complete. Changes made to this computer:");
    expect(qt.doneLead(done(true, ["x"]))).toBe("Setup is complete. Resolve the following before turning access on:");
    expect(qt.doneLead(done(false, ["x"]))).toBe("The operation did not complete:");
  });

  test("where this computer stands with the window's server", () => {
    const here = (linked: { server: string; alias: string } | null, isHere: boolean, setUp = true) => ({
      installed: true,
      setUp,
      linked,
      here: isHere,
      name: "laptop",
    });
    const link = { server: "https://a.example", alias: "laptop" };
    expect(qt.standing(here(link, true), ["laptop"])).toEqual({
      alias: "laptop",
      linkedHere: true,
      elsewhere: null,
      forgotten: false,
      controls: true,
    });
    expect(qt.standing(here(link, true), []).forgotten).toBe(true);
    expect(qt.standing(here(link, false), []).elsewhere).toBe("https://a.example");
    expect(qt.standing(here(null, false), []).controls).toBe(false);
    expect(qt.standing(null, []).controls).toBe(false);
  });
});
