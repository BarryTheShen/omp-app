/**
 * The app stays connected a while after its person leaves it (`stayConnected.ts`): silence keeps it going, for the
 * minutes chosen and no longer. iOS itself is not here: a stand-in player says what it was told.
 */
import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { players } from "./fakeAudio";
import { files, phone } from "./fakeFiles";

const { backInFront, setStayMinutes, stayOn } = await import("../src/stayConnected");
const { silentWav, stayFrom, stillStays } = await import("../src/stayMinutes");

const START = Date.parse("2026-12-22T12:00:00Z");
const at = (minutes: number) => setSystemTime(new Date(START + minutes * 60_000));

afterAll(() => setSystemTime());

beforeEach(() => {
  backInFront();
  players.length = 0;
  files.clear();
  setStayMinutes(10);
  at(0);
});

describe("staying connected after the app is left", () => {
  test("silence is played stretch after stretch until the minutes are over, then nothing keeps the app going", async () => {
    await stayOn();
    const [player] = players;
    expect(player?.source.uri).toContain("silence-60.wav");
    expect(player?.playing).toBe(true);
    at(5);
    await player?.finish();
    expect(player?.playing).toBe(true);
    at(10);
    await player?.finish();
    expect([player?.playing, player?.removed, players.length]).toEqual([false, true, 1]);
    // The next leaving starts its own.
    await stayOn();
    expect(players).toHaveLength(2);
  });

  test("the first time, and after an app that ended as it wrote it, the silence is all there as it plays", async () => {
    files.set("caches/silence-60.wav", "");
    phone.writesLater = true;
    try {
      await stayOn();
      expect(players).toHaveLength(1);
      expect(files.get("caches/silence-60.wav")?.length).toBe(silentWav(60).length);
    } finally {
      phone.writesLater = false;
    }
  });

  test("the return ends it and says whether the app went on all the while, by its clock", async () => {
    let look: () => void = () => undefined;
    const real = globalThis.setInterval;
    globalThis.setInterval = ((next: () => void) => {
      look = next;
      return 0;
    }) as unknown as typeof setInterval;
    let now = START;
    const pass = (seconds: number) => {
      now += seconds * 1_000;
      setSystemTime(new Date(now));
    };
    /** The app going on for `minutes`: it looks at the clock every two seconds. */
    const goesOn = (minutes: number) => {
      for (let turn = 0; turn < minutes * 30; turn += 1) {
        pass(2);
        look();
      }
    };
    try {
      await stayOn();
      goesOn(3);
      // Between two stretches of silence nothing plays: it went on all the same.
      const [first] = players;
      if (first === undefined) throw new Error("no stay");
      first.playing = false;
      expect(backInFront()).toEqual({ stoodStillMs: 2_000, wentOn: true });
      expect([first.playing, first.removed]).toEqual([false, true]);
      expect(backInFront()).toBeNull();
      // Frozen for a while, though it plays again since: what it knew of its link is old.
      await stayOn();
      goesOn(1);
      pass(3_600);
      goesOn(1);
      expect(players[1]?.playing).toBe(true);
      expect(backInFront()?.wentOn).toBe(false);
      expect(players[1]?.removed).toBe(true);
      // Frozen until this very moment.
      await stayOn();
      pass(60);
      expect(backInFront()).toEqual({ stoodStillMs: 60_000, wentOn: false });
    } finally {
      globalThis.setInterval = real;
    }
  });

  test("back before iOS was ready to play: nothing starts", async () => {
    const leaving = stayOn();
    backInFront();
    await leaving;
    expect(players).toHaveLength(0);
  });

  test("turned off, the app is frozen as before; always, it goes on past any time", async () => {
    setStayMinutes(0);
    await stayOn();
    expect(players).toHaveLength(0);
    setStayMinutes(null);
    await stayOn();
    at(600);
    await players[0]?.finish();
    expect(players[0]?.playing).toBe(true);
  });

  test("sound that stopped by itself (headphones taken off, a call) goes on a moment later, each time later", async () => {
    const waits: number[] = [];
    let run: () => void = () => undefined;
    const real = globalThis.setTimeout;
    globalThis.setTimeout = ((next: () => void, ms: number) => {
      waits.push(ms);
      run = next;
      return 0;
    }) as unknown as typeof setTimeout;
    try {
      await stayOn();
      const player = players[0];
      if (player === undefined) throw new Error("no stay");
      player.pause();
      // A call goes on: the sound does not start.
      player.play = () => player.tell({});
      run();
      run();
      expect(waits).toEqual([1_000, 2_000, 4_000]);
    } finally {
      globalThis.setTimeout = real;
    }
  });

  test("the choice is kept on the phone; a damaged one is the usual ten minutes", () => {
    setStayMinutes(30);
    expect(files.get("documents/stay-connected.json")).toBe("30");
    expect([stayFrom(30), stayFrom(null), stayFrom(0), stayFrom(7), stayFrom(undefined)]).toEqual([
      30,
      null,
      0,
      10,
      10,
    ]);
    expect([stillStays(10, 0, 599_999), stillStays(10, 0, 600_000)]).toEqual([true, false]);
  });

  test("the silence is a WAV file of its length: one byte a sample, each at the middle", () => {
    const wav = silentWav(2);
    const words = (from: number, to: number) => new TextDecoder().decode(wav.slice(from, to));
    expect([words(0, 4), words(8, 16), words(36, 40)]).toEqual(["RIFF", "WAVEfmt ", "data"]);
    const view = new DataView(wav.buffer);
    expect(view.getUint32(40, true)).toBe(16_000);
    expect(view.getUint32(4, true)).toBe(wav.length - 8);
    expect(new Set(wav.slice(44))).toEqual(new Set([128]));
  });
});
