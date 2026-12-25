import type { MomentsSummary } from "@omp-app/contracts";
import * as contracts from "@omp-app/contracts";
import { describe, expect, it } from "vitest";
import {
  against,
  amountWords,
  asked,
  dayWords,
  deviceWords,
  kindWords,
  labelEvery,
  labelledBars,
  rateOf,
  rateWords,
  speedBars,
  speedHeadline,
  stepTime,
  stepWords,
  together,
  usedWords,
  versionWords,
  whyWords,
} from "./speed";

const used = (minutes: number, moments: number) => ({
  useMs: minutes * 60_000,
  moments,
  blames: { network: moments, server: 0, design: 0, app: 0, unexplained: 0 },
});

describe("slow moments in a minute of use", () => {
  it("a rate needs a minute of use, and reads as short as it can", () => {
    expect(rateOf(used(0.5, 9))).toBeNull();
    expect(rateOf(used(10, 22))).toBeCloseTo(2.2);
    expect([12.4, 2.2, 0.4, 0.05, 0].map(rateWords)).toEqual(["12", "2.2", "0.4", "0.05", "0"]);
    expect(together([used(10, 4), used(20, 2)])).toEqual(used(30, 6));
  });

  it("a version that runs worse, or better, than the one before it says so; little use and chance do not", () => {
    expect(against(used(60, 60), used(30, 60))).toBe("worse");
    expect(against(used(60, 120), used(30, 6))).toBe("better");
    expect(against(used(60, 60), used(30, 35))).toBeNull();
    // Five minutes with it, or two moments in all.
    expect(against(used(60, 60), used(5, 60))).toBeNull();
    expect(against(used(60, 0), used(60, 2))).toBeNull();
    expect(against(undefined, used(60, 60))).toBeNull();
    // From none at all to some.
    expect(against(used(60, 0), used(60, 9))).toBe("worse");
  });

  it("versions, days and devices are named as their person knows them", () => {
    expect(versionWords({ app: "7d32953 1797931105234", server: "0.3.2277" })).toMatch(
      /^Update of Dec 2[12], \d+:18 [AP]M$/,
    );
    expect(versionWords({ app: "index-CUqolVrb.js", server: "0.3.2277" })).toBe("Version 0.3.2277");
    expect(versionWords({ app: "index-CUqolVrb.js", server: null })).toBe("An older version");
    expect(versionWords({ app: "0.2.147", server: "0.3.2277" })).toBe("Version 0.2.147");
    expect(dayWords("2026-12-01")).toBe("Dec 1");
    expect(["iphone", "omp-desktop", "desktop-webkit", "browser-gecko"].map(deviceWords)).toEqual([
      "iPhone",
      "Desktop",
      "Old desktop app",
      "Browser",
    ]);
    expect([20_000, 23 * 60_000, 65 * 60_000].map(usedWords)).toEqual([
      "under a minute",
      "23 min",
      "1 h 5 min",
    ]);
    expect([amountWords(240, "ms"), amountWords(2_900, "ms"), amountWords(340, "pt")]).toEqual([
      "240 ms",
      "2.9 s",
      "340 pt",
    ]);
  });

  it("the graph has a bar for each of the last two weeks' days, or each version beside the one before it", () => {
    const now = new Date(2026, 11, 22, 21).getTime();
    const summary: MomentsSummary = {
      devices: [{ device: "iphone", useMs: 1 }],
      device: "iphone",
      of: null,
      days: [
        { day: "2026-12-20", ...used(60, 120) },
        { day: "2026-12-22", ...used(20, 8) },
      ],
      versions: [
        { app: "a.js", server: "0.3.1", from: now - 2 * 86_400_000, ...used(60, 120) },
        { app: "b.js", server: "0.3.2", from: now, ...used(20, 8) },
      ],
      kinds: [],
    };
    const days = speedBars(summary, "day", now);
    expect(days).toHaveLength(14);
    expect(days.map((bar) => bar.label).slice(-3)).toEqual(["Dec 20", "Dec 21", "Dec 22"]);
    expect(days.map((bar) => bar.rateWords).slice(-3)).toEqual(["2.0", "", "0.4"]);
    expect(days.at(-2)?.words).toBe("Dec 21: not used.");
    expect(speedBars(summary, "version", now).map((bar) => bar.words)).toEqual([
      "Version 0.3.1: 2.0 a minute, 120 slow moments in 1 h 0 min of use. Network 120.",
      "Version 0.3.2: 0.4 a minute, 8 slow moments in 20 min of use, better than the version before. Network 8.",
    ]);
    expect(speedHeadline(summary, now)).toEqual({
      rate: "0.4",
      words: "slow moments a minute today, in 20 min of use; 2.0 in the days before.",
    });
    expect(speedHeadline({ ...summary, days: summary.days.slice(0, 1) }, now).words).toBe(
      "slow moments a minute on Dec 20, in 1 h 0 min of use.",
    );
  });

  it("a recording reads as what happened, not as the app's own names", () => {
    expect(
      stepWords({
        at: 0,
        what: "answer A1.sessionFileStore.readEntryWindow",
        took: 2_900,
        kb: 9.4,
        ms: 40,
      }),
    ).toBe("Got the chat's messages after 2.9 s (9 KB), busy for 40 ms");
    expect(stepWords({ at: 0, what: "ping", took: 1_900 })).toBe(
      "A test signal to the server took 1.9 s",
    );
    expect(stepWords({ at: 0, what: "waiting for A0.threads.list", took: 3_200 })).toBe(
      "Still waiting for Workbench after 3.2 s",
    );
    expect(stepWords({ at: 0, what: "drew rows", n: 14, ms: 120, times: 3 })).toBe(
      "Messages were drawn (14), 3 times, busy for 120 ms",
    );
    expect(stepWords({ at: 0, what: "tap" })).toBe("You tapped");
    expect(stepWords({ at: 0, what: "something new" })).toBe("Something new");
    expect([-1_240, 20, 2_900].map(stepTime)).toEqual(["-1.2 s", "0 s", "+2.9 s"]);
  });

  it("why one came reads in plain words, whatever the server names", () => {
    expect(whyWords("as drew chat, drew chat, drew chat")).toBe("While drawing the chat");
    expect(
      whyWords("as newest messages landed (48), older messages landed (585), screen Chat + chats"),
    ).toBe(
      "While taking in the newest messages, taking in older messages, opening the Chat + chats screen",
    );
    expect(whyWords("waited on A0.app.appUpdates while a ping beside it took 291 ms")).toBe(
      "Waited on the app's own state while a test signal took 291 ms",
    );
    expect(
      whyWords(
        "the link was down 4.0 s; a ping beside it took 1.9 s, 2 of 3 pings lost; waited on A1.sessionFileStore.readEntryWindow (31 KB) (relay tok)",
      ),
    ).toBe(
      "The connection was gone for 4.0 s; a test signal took 1.9 s, 2 of 3 test signals were lost; waited on the chat's messages (31 KB) (relay tok)",
    );
    expect(whyWords("only drew chat list 22 ms, drew transcript 13 ms recorded")).toBe(
      "Only drawing the chat list 22 ms, drawing the messages 13 ms recorded",
    );
    expect(whyWords("only news A0.chatSession.event:message_update 2 ms recorded")).toBe(
      "Only news of what happens in the chat 2 ms recorded",
    );
    expect(whyWords("the server worked 1.1 s on subscribe A0.todos.changed")).toBe(
      "The server worked 1.1 s on the to-do list",
    );
    expect(whyWords("nothing recorded near it")).toBe("Nothing recorded near it");
  });

  it("every call of the app has a name its person knows", () => {
    const ports = Object.values(contracts).flatMap((each) =>
      typeof each === "object" && each !== null && "methods" in each && "name" in each
        ? [String(each.name)]
        : [],
    );
    expect(ports.length).toBeGreaterThan(30);
    expect(ports.filter((port) => asked(`${port}.list`).startsWith("A"))).toEqual([]);
  });

  it("a wait the person left before it ended says so", () => {
    expect(kindWords("usage: this chat (left)")).toBe("Usage: this chat, left before it was there");
    expect(kindWords("held")).toBe("Froze for a moment");
  });
});

describe("the days written under the graph", () => {
  const summary = { device: "browser", devices: [], days: [], versions: [], kinds: [] };
  const bars = speedBars(
    summary as unknown as MomentsSummary,
    "day",
    Date.parse("2026-12-25T12:00Z"),
  );
  const named = (width: number, chosen: string | null): readonly number[] => {
    const which = labelledBars(bars, chosen, labelEvery(width, bars.length));
    return bars.flatMap((bar, index) => (which.has(bar.key) ? [index] : []));
  };

  it("all of them where they fit, else as many as stand side by side, counted back from today", () => {
    expect(named(600, null)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(named(350, null)).toEqual([1, 3, 5, 7, 9, 11, 13]);
    expect(named(200, null)).toEqual([1, 4, 7, 10, 13]);
  });

  it("the chosen one always, in place of those it would run into", () => {
    expect(named(350, bars[8]?.key ?? null)).toEqual([1, 3, 5, 8, 11, 13]);
    expect(named(350, bars[12]?.key ?? null)).toEqual([1, 3, 5, 7, 9, 12]);
  });

  it("no two of them ever closer than a day's name is wide", () => {
    for (let width = 120; width <= 900; width += 13)
      for (const chosen of [null, ...bars.map((bar) => bar.key)]) {
        const at = named(width, chosen);
        const apart = at.slice(1).map((index, before) => index - (at[before] ?? 0));
        expect(Math.min(...apart) * (width / bars.length)).toBeGreaterThanOrEqual(39.9);
      }
  });

  it("none before the graph is measured", () => {
    expect(labelledBars(bars, null, null).size).toBe(0);
  });
});
