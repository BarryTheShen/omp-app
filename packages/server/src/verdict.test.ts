import { describe, expect, test } from "bun:test";
import type { DeviceEvent, MomentStep } from "@omp-app/contracts";
import { noticed, verdictOf } from "./verdict";

const wait = (ms: number, steps: MomentStep[]): DeviceEvent => ({
  type: "wait",
  name: "chat: older messages",
  ms,
  steps,
});
/** What the server spent on a call, by its id. */
const server = (times: Record<string, number>) => (call: string) =>
  times[call] === undefined ? undefined : { serverMs: times[call], bytes: 10_000 };

describe("whose a wait was", () => {
  const answer = (took: number, call = "7"): MomentStep => ({
    at: 20,
    what: "answer A1.sessionFileStore.readEntryWindow",
    took,
    ms: 9,
    kb: 128,
    call,
  });

  test("the network's, when a ping beside the link waited too", () => {
    const verdict = verdictOf(
      wait(4_600, [answer(4_500), { at: 700, what: "ping", took: 2_100 }]),
      server({ 7: 40 }),
    );
    expect(verdict.blame).toBe("network");
    expect(verdict.why).toBe(
      "a ping beside it took 2.1 s; waited for A1.sessionFileStore.readEntryWindow (128 KB)",
    );
    expect(verdict.parts).toEqual({ app: 9, server: 40, network: 4_551 });
  });

  test("our design's, when the ping came straight back: the answer was behind our own data, or too big", () => {
    const verdict = verdictOf(
      wait(4_600, [
        answer(4_500),
        { at: 700, what: "ping", took: 262 },
        { at: 2_700, what: "ping", took: 271 },
      ]),
      server({ 7: 40 }),
    );
    expect(verdict.blame).toBe("design");
    expect(verdict.why).toContain("(128 KB) while a ping beside it took 262 ms");
  });

  test("the server's, when it worked on that call for most of it", () => {
    const verdict = verdictOf(
      wait(2_100, [
        // Another answer came meanwhile: it is not the one the wait ended with.
        { at: 100, what: "answer A0.threads.list", took: 600, ms: 4, call: "6" },
        { ...answer(2_000), what: "answer A0.stats.chat" },
        { at: 800, what: "ping", took: 260 },
      ]),
      server({ 6: 550, 7: 1_700 }),
    );
    expect(verdict.blame).toBe("server");
    expect(verdict.why).toBe("the server worked 1.7 s on A0.stats.chat (128 KB)");
  });

  test("the app's, when it was busy itself while the answer was long there", () => {
    const verdict = verdictOf(
      wait(1_800, [
        { ...answer(300), ms: 200 },
        { at: 520, what: "worked out rows", ms: 300, n: 2_700 },
        { at: 820, what: "drew chat", ms: 900 },
        { at: 700, what: "ping", took: 250 },
      ]),
      server({ 7: 30 }),
    );
    expect(verdict.blame).toBe("app");
    expect(verdict.why).toBe(
      "the app was busy with drew chat 900 ms, worked out rows 300 ms, reading A1.sessionFileStore.readEntryWindow 200 ms",
    );
  });

  test("a link that was down is the network's, for as long as it was", () => {
    const verdict = verdictOf(
      wait(6_000, [
        { at: 1_000, what: "link reconnecting" },
        { at: 4_500, what: "link connecting" },
        { at: 5_000, what: "link open" },
        { ...answer(800), at: 5_050 },
        { at: 1_000, what: "ping lost", took: 10_000 },
      ]),
      server({ 7: 20 }),
    );
    expect(verdict.blame).toBe("network");
    expect(verdict.why).toStartWith("the link was down 4.0 s; 1 of 1 pings lost");
  });

  test("a ping still out when the wait ended counts once it is late, and an older quick one no more", () => {
    const steps = (out: number): MomentStep[] => [
      answer(2_450),
      { at: -1_200, what: "ping", took: 250 },
      { at: 700, what: "waiting for ping", took: out },
    ];
    expect(verdictOf(wait(2_500, steps(1_800)), server({ 7: 20 }))).toMatchObject({
      blame: "network",
      why: "a ping beside it took 1.8 s; waited for A1.sessionFileStore.readEntryWindow (128 KB)",
    });
    // Sent a moment ago: it says nothing yet, and the one before the wait does.
    expect(verdictOf(wait(2_500, steps(300)), server({ 7: 20 })).blame).toBe("design");
  });

  test("a ping on its way since before the wait tells of it too", () => {
    const steps = (ping: MomentStep): MomentStep[] => [answer(2_450), ping];
    const from = (ping: MomentStep) => verdictOf(wait(2_500, steps(ping)), server({ 7: 20 }));
    expect(from({ at: -3_500, what: "waiting for ping", took: 6_000 }).blame).toBe("network");
    expect(from({ at: -3_500, what: "ping", took: 4_000 }).blame).toBe("network");
    // One that was back long before says nothing of it.
    expect(from({ at: -3_500, what: "ping", took: 900 }).blame).toBe("unexplained");
  });

  test("one left without an answer names the call still out", () => {
    const verdict = verdictOf(
      wait(9_000, [
        { at: 10, what: "waiting for A0.app.serverInfo", took: 8_990, call: "3" },
        { at: 700, what: "ping", took: 240 },
      ]),
      server({}),
    );
    expect(verdict).toMatchObject({ blame: "design" });
    expect(verdict.why).toBe("waited for A0.app.serverInfo while a ping beside it took 240 ms");
  });

  test("with no ping beside it nobody is blamed for what is left", () => {
    expect(verdictOf(wait(1_100, [answer(1_000)]), server({ 7: 20 }))).toMatchObject({
      blame: "unexplained",
      why: "no ping beside it, waited for A1.sessionFileStore.readEntryWindow (128 KB)",
    });
  });
});

describe("whose a hold or a move was", () => {
  test("a hold names what held the app; one the recording does not cover says so", () => {
    const hold = (steps: MomentStep[]): DeviceEvent => ({ type: "hitch", ms: 600, steps });
    expect(
      verdictOf(
        hold([
          { at: 40, what: "worked out rows", ms: 90 },
          { at: 130, what: "drew rows", ms: 420, n: 14 },
          { at: -900, what: "drew chat list", ms: 700 },
        ]),
        server({}),
      ),
    ).toEqual({ blame: "app", why: "drew rows 420 ms, worked out rows 90 ms" });
    expect(verdictOf(hold([{ at: 40, what: "drew chat", ms: 30 }]), server({}))).toEqual({
      blame: "unexplained",
      why: "the recording shows only drew chat 30 ms",
    });
    expect(
      verdictOf({ type: "freeze", ms: 2_500, where: "onScroll · index.js" }, server({})),
    ).toEqual({ blame: "app", why: "at onScroll · index.js" });
  });

  test("text that moved names what landed or was drawn then", () => {
    expect(
      verdictOf(
        {
          type: "jump",
          name: "the text being read",
          px: 2_051,
          steps: [
            { at: -20, what: "older messages landed", n: 40 },
            { at: 4, what: "drew rows", ms: 120, n: 12 },
            { at: -2_500, what: "screen Chat" },
          ],
        },
        server({}),
      ),
    ).toEqual({ blame: "app", why: "as older messages landed (40), drew rows (12)" });
  });
});

describe("what a person could notice", () => {
  test("a short hold only with their hand on the app; a long one always; a wait past a second", () => {
    const hold = (ms: number, steps: MomentStep[]): DeviceEvent => ({ type: "hitch", ms, steps });
    expect(noticed(hold(250, [{ at: 0, what: "news A0.chatSession.event", ms: 200 }]))).toBe(false);
    expect(noticed(hold(250, [{ at: -100, what: "tap" }]))).toBe(true);
    expect(noticed(hold(250, [{ at: -2_000, what: "tap" }]))).toBe(false);
    expect(noticed(hold(700, []))).toBe(true);
    // From an app that keeps no recording, nobody can tell: it counts.
    expect(noticed({ type: "hitch", ms: 250 })).toBe(true);
    expect(noticed(wait(900, []))).toBe(false);
    expect(noticed(wait(1_200, []))).toBe(true);
  });
});
