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

import type { ThreadId } from "@omp-app/contracts";
import type { VoicePlace } from "./place";
import { VoiceSession } from "./session";

/** What the server has of the recordings by now; empty while nothing is written out. */
let written: SpeechRecording[] = [];
const client = {
  subscribe: async () => ({ unsubscribe: async () => undefined }),
  onOutage: () => () => undefined,
  port: () => ({ list: async () => ({ recordings: written }) }),
} as unknown as AppClient;
const reply = { kind: "thread", id: "t1" } as unknown as VoicePlace;
/** A session with the box of `reply` on the page, and what takes that box away. */
function withBox() {
  const session = new VoiceSession(client);
  return { session, leave: session.boxAt(reply) };
}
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
    const { session } = withBox();
    await session.start(reply);
    const first = session.getSnapshot().recordingId;
    const text = session.done();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.getSnapshot().phase).toBe("finishing");
    await session.cancel();
    expect(session.getSnapshot().phase).toBe("idle");
    await session.start(reply);
    writeOut(first, "too late");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await text).toBeNull();
    expect(session.getSnapshot()).toMatchObject({ phase: "recording", recording: null });
  });

  test("is in the box once it has come", async () => {
    const { session } = withBox();
    await session.start(reply);
    const text = session.done();
    writeOut(session.getSnapshot().recordingId, "said");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await text).toBe("said");
    expect(session.getSnapshot().phase).toBe("idle");
  });
});

describe("a recording whose box goes", () => {
  test("pauses with the microphone off, and goes on once its box is back", async () => {
    const { session, leave } = withBox();
    await session.start(reply);
    expect(mic.on).toBe(true);
    leave();
    await vi.advanceTimersByTimeAsync(0);
    expect(mic.on).toBe(false);
    expect(session.getSnapshot()).toMatchObject({ phase: "paused", place: reply });
    session.boxAt(reply);
    await session.resume();
    expect(mic.on).toBe(true);
    expect(session.getSnapshot().phase).toBe("recording");
  });

  test("goes on while another box of the same place shows, or the box is only drawn anew", async () => {
    const { session, leave } = withBox();
    await session.start(reply);
    const second = session.boxAt(reply);
    leave();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot().phase).toBe("recording");
    second();
    session.boxAt(reply);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot().phase).toBe("recording");
  });

  test("goes on in a new chat that gets its id meanwhile", async () => {
    const session = new VoiceSession(client);
    const chat: VoicePlace = { kind: "chat", threadId: null, pane: "p1" };
    const begun: VoicePlace = { ...chat, threadId: "c1" as ThreadId };
    const leave = session.boxAt(chat);
    await session.start(chat);
    leave();
    session.renamed(chat, begun);
    session.boxAt(begun);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot()).toMatchObject({ phase: "recording", place: begun });
  });

  test("while its text is on the way keeps the text for Done", async () => {
    const { session, leave } = withBox();
    await session.start(reply);
    const text = session.done();
    leave();
    writeOut(session.getSnapshot().recordingId, "said");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await text).toBeNull();
    expect(session.getSnapshot().phase).toBe("review");
    session.boxAt(reply);
    expect(await session.done(true)).toBe("said");
  });
});
