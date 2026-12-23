import type { AppClient } from "@omp-app/client";
import type { SpeechRecording } from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const local = vi.hoisted(() => ({
  beginRecording: vi.fn(async () => undefined),
  endRecording: vi.fn(async () => undefined),
  keepPartial: vi.fn(async () => undefined),
  keepPiece: vi.fn(async () => undefined),
  recoverUnfinished: vi.fn(async () => []),
  drain: vi.fn(async () => true),
  unsentCount: vi.fn(async () => 0),
}));
vi.mock("./local", () => local);
/** Whether the microphone is on, and a second of speech for whoever stops it. */
const mic = vi.hoisted(() => ({ on: false }));
vi.mock("./capture", () => ({
  startCapture: async () => {
    mic.on = true;
    return {
      stop: () => {
        mic.on = false;
        return new Int16Array(16_000);
      },
      peek: () => new Int16Array(0),
      level: () => 0,
    };
  },
}));

import { VoiceSession } from "./session";

/** What the server has of the recordings by now; empty while nothing is written out. */
let written: SpeechRecording[] = [];
const client = {
  subscribe: async () => ({ unsubscribe: async () => undefined }),
  onOutage: () => () => undefined,
  port: () => ({ list: async () => ({ recordings: written }) }),
} as unknown as AppClient;
const writeOut = (id: string | null, text: string): void => {
  written = [
    { id, startedAt: 1, text, pieces: [{ index: 0, state: "done", ms: 1_000, text }] },
  ] as unknown as SpeechRecording[];
};

beforeEach(() => {
  vi.useFakeTimers();
  written = [];
  mic.on = false;
  const events = { addEventListener: () => undefined, removeEventListener: () => undefined };
  vi.stubGlobal("window", events);
  vi.stubGlobal("document", { ...events, visibilityState: "visible" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a recording that is done, its text still on the way", () => {
  test("gives the box back when it is left, and its text goes to no box, nor to the next recording's", async () => {
    const session = new VoiceSession(client);
    await session.start("a");
    const first = session.getSnapshot().recordingId;
    const text = session.done();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.getSnapshot().phase).toBe("finishing");
    await session.cancel();
    expect(session.getSnapshot().phase).toBe("idle");
    await session.start("a");
    writeOut(first, "too late");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await text).toBeNull();
    expect(session.getSnapshot()).toMatchObject({ phase: "recording", recording: null });
  });

  test("is in the box once it has come", async () => {
    const session = new VoiceSession(client);
    await session.start("a");
    const text = session.done();
    writeOut(session.getSnapshot().recordingId, "said");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await text).toBe("said");
    expect(session.getSnapshot().phase).toBe("idle");
  });
});
