import { beforeEach, describe, expect, setSystemTime, test, vi } from "bun:test";
import "./fakeAudio";
import { files, phone } from "./fakeFiles";
import "./fakeReactNative";

// The modules are loaded after the Bun fakes are registered, so native APIs stay out of these session tests.
const { NativeVoice, recordingUnderWay, recordsFor, voiceFor } = await import("../src/voice");
const { voiceLocal } = await import("../src/voiceLocal");
const { encodeWav } = await import("../../ui/src/voice/wav");

type Piece = {
  index: number;
  state: "stored" | "transcribing" | "done" | "failed";
  ms: number;
  text?: string;
};
type Recording = {
  id: string;
  startedAt: number;
  pieceCount?: number;
  pieces: Piece[];
  text: string;
};

class FakePort {
  readonly recordings = new Map<string, Recording>();
  readonly uploadIds: string[] = [];
  readonly finishIds: string[] = [];
  discards = 0;
  failNext = false;
  holdTranscription = false;
  /** The line is away: nothing is taken. */
  away = false;
  /** No line at all: what is sent waits for one (`waitForOpen` of the client). */
  noLine: Promise<void> | null = null;
  linkBack: () => void = () => undefined;
  /** The bytes of each piece taken, by recording and number. */
  readonly taken = new Map<string, Uint8Array>();
  readonly listed = Promise.withResolvers<void>();
  async putPiece(args: { recordingId: string; startedAt: number; index: number; data: string }) {
    if (this.noLine !== null) await this.noLine;
    if (this.away) throw new Error("The connection to the server was closed");
    this.taken.set(
      `${args.recordingId} ${args.index}`,
      Uint8Array.from(Buffer.from(args.data, "base64")),
    );
    this.uploadIds.push(args.recordingId);
    const current = this.recordings.get(args.recordingId) ?? {
      id: args.recordingId,
      startedAt: args.startedAt,
      pieces: [],
      text: "",
    };
    current.pieces[args.index] = { index: args.index, state: "stored", ms: 12_000 };
    this.recordings.set(args.recordingId, current);
    return { complete: true, received: 0 };
  }
  async finish(args: { recordingId: string; pieceCount: number }) {
    this.finishIds.push(args.recordingId);
    const current = this.recordings.get(args.recordingId) ?? {
      id: args.recordingId,
      startedAt: Date.now(),
      pieces: [],
      text: "",
    };
    current.pieceCount = args.pieceCount;
    current.pieces = Array.from({ length: args.pieceCount }, (_, index): Piece => {
      const state: Piece["state"] = this.holdTranscription
        ? "transcribing"
        : this.failNext
          ? "failed"
          : "done";
      return {
        index,
        state,
        ms: 12_000,
        ...(this.holdTranscription || this.failNext ? {} : { text: `piece ${index}` }),
      };
    });
    this.failNext = false;
    current.text = current.pieces
      .filter((piece) => piece.state === "done")
      .map((piece) => piece.text)
      .join(" ");
    this.recordings.set(args.recordingId, current);
    return current;
  }
  async list() {
    this.listed.resolve();
    return { recordings: [...this.recordings.values()] };
  }
  async retry(args: { recordingId: string; index: number }) {
    const recording = this.recordings.get(args.recordingId)!;
    recording.pieces[args.index] = {
      index: args.index,
      state: "done",
      ms: 12_000,
      text: "retried",
    };
    recording.text = recording.pieces
      .map((piece) => piece.text ?? "")
      .filter(Boolean)
      .join(" ");
    return recording;
  }
  completeTranscription(): void {
    for (const recording of this.recordings.values()) {
      recording.pieces = recording.pieces.map(
        (piece): Piece => ({ ...piece, state: "done", text: `piece ${piece.index}` }),
      );
      recording.text = recording.pieces.map((piece) => piece.text).join(" ");
    }
  }
  async discard(args: { recordingId: string }) {
    this.discards++;
    this.recordings.delete(args.recordingId);
    return {};
  }
  readonly traces: Array<{ marks: Record<string, number>; supported: string[] }> = [];
}
class FakeStream {
  starts = 0;
  stops = 0;
  async start() {
    this.starts++;
  }
  onStop: (() => void) | null = null;
  stop() {
    this.stops++;
    this.onStop?.();
  }
}

function setup() {
  const port = new FakePort();
  const client = {
    port: () => port,
    noteTrace: (trace: FakePort["traces"][number]) => {
      port.traces.push(trace);
    },
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    onOutage: (back: () => void) => {
      port.linkBack = back;
      return () => undefined;
    },
  } as never;
  const voice = voiceFor(client);
  const stream = new FakeStream();
  voice.setStream(stream);
  const onText: Array<[string, boolean]> = [];
  return {
    client,
    port,
    voice,
    stream,
    onText,
    start: () =>
      voice.start({ key: () => "chat", title: "Chat" }, (text, send) => onText.push([text, send])),
  };
}
async function until(done: () => boolean): Promise<void> {
  for (let looks = 0; looks < 2_000 && !done(); looks++) await Bun.sleep(1);
  expect(done()).toBe(true);
}
/** The first piece of the recording is on the phone, and its record says so. */
const kept = (id: string) => () =>
  (files.get(`documents/voice-recordings/${id}.recording.json`) ?? "").includes('"kept":1');
function speak(voice: InstanceType<typeof NativeVoice>, seconds = 12): void {
  voice.take({ sampleRate: 16_000, data: new Float32Array(16_000 * seconds).fill(0.08) } as never);
}
test("Done stops capture before finishing and uploads samples in the final buffer", async () => {
  const { voice, port, stream, onText, start } = setup();
  await start();
  stream.onStop = () => speak(voice, 2);
  await voice.done();
  expect(stream.stops).toBe(1);
  expect(port.uploadIds).toHaveLength(1);
  expect(port.finishIds).toHaveLength(1);
  expect(onText).toEqual([["piece 0", false]]);
});

test("Send now sends recognized text as a message", async () => {
  const { voice, port, onText, start } = setup();
  await start();
  speak(voice, 2);
  await voice.done(true);
  expect(port.uploadIds).toHaveLength(1);
  expect(onText).toEqual([["piece 0", true]]);
});

/** A 220 Hz tone at this loudness (dB RMS), 0.1 s at 16 kHz. */
function tone(db: number): Float32Array {
  const amplitude = 10 ** (db / 20) * Math.SQRT2;
  return Float32Array.from(
    { length: 1600 },
    (_, i) => amplitude * Math.sin((2 * Math.PI * 220 * i) / 16_000),
  );
}

test("a recording is its own chat's alone, also once a new chat has its id", async () => {
  const { voice } = setup();
  let id = "new";
  const mine = { key: () => `chat:${id}`, title: "Mine" };
  await voice.start(mine, () => undefined);
  expect(recordsFor(voice.getSnapshot(), { key: () => "chat:other", title: "Other" })).toBe(false);
  id = "t-1";
  // Another screen of the same chat.
  expect(recordsFor(voice.getSnapshot(), { key: () => "chat:t-1", title: "Mine" })).toBe(true);
  await voice.cancel();
  expect(recordsFor(voice.getSnapshot(), mine)).toBe(false);
});

test("speech at an ordinary loudness fills most of the level line, silence and room noise none of it", async () => {
  const { voice, start } = setup();
  await start();
  // -30 dB RMS: talking into the phone. On the browser's scale it filled 61%, which still read as too small.
  voice.take({ sampleRate: 16_000, data: tone(-30) } as never);
  expect(voice.levelNow()).toBeGreaterThan(0.75);
  voice.take({ sampleRate: 16_000, data: tone(-56) } as never);
  expect(voice.levelNow()).toBe(0);
  voice.take({ sampleRate: 16_000, data: new Float32Array(1600) } as never);
  expect(voice.levelNow()).toBe(0);
});

test("a recording reports how loud it reached the microphone when it stops", async () => {
  const { voice, port, start } = setup();
  await start();
  for (let i = 0; i < 9; i++) voice.take({ sampleRate: 16_000, data: tone(-40) } as never);
  voice.take({ sampleRate: 16_000, data: tone(-25) } as never);
  voice.pause();
  const trace = port.traces.find((each) => each.supported.includes("voice-level"));
  expect(trace?.marks).toEqual({ p50_below_db: 40, p90_below_db: 40, blocks: 10 });
});

beforeEach(() => files.clear());

describe("NativeVoice lifecycle", () => {
  test("pause and resume continue the same recording", async () => {
    const { voice, stream, port, start } = setup();
    await start();
    speak(voice);
    voice.pause();
    expect(voice.getSnapshot().phase).toBe("paused");
    await voice.resume();
    speak(voice);
    await voice.done();
    expect(stream.starts).toBe(2);
    expect(new Set(port.uploadIds).size).toBe(1);
    expect(voice.getSnapshot().phase).toBe("idle");
  });

  test("a system-stopped microphone can resume", async () => {
    const { voice, stream, start } = setup();
    await start();
    const id = voice.getSnapshot().recordingId;
    voice.stopped();
    expect(voice.getSnapshot().phase).toBe("stopped");
    await voice.resume();
    expect(stream.starts).toBe(2);
    expect(voice.getSnapshot().recordingId).toBe(id);
    expect(voice.getSnapshot().phase).toBe("recording");
    await voice.cancel();
  });

  test("finishing waits for transcription before it leaves the finishing phase", async () => {
    vi.useFakeTimers();
    try {
      const { client, voice, port, start } = setup();
      expect(recordingUnderWay(client)).toBe(false);
      await start();
      speak(voice);
      port.holdTranscription = true;
      const finishing = voice.done();
      await port.listed.promise;
      expect(voice.getSnapshot().phase).toBe("finishing");
      // No reload for a theme meanwhile (`useThemeSync`): its words are not in the box yet.
      expect(recordingUnderWay(client)).toBe(true);
      port.completeTranscription();
      vi.advanceTimersByTime(500);
      await finishing;
      expect(voice.getSnapshot().phase).toBe("idle");
      expect(recordingUnderWay(client)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("Send now, and the phone locked before the words came: they go once it is looked at again", async () => {
    const { voice, port, onText, start } = setup();
    await start();
    speak(voice, 2);
    port.holdTranscription = true;
    const sent = voice.done(true);
    // It has asked once, and waits before its next look.
    await until(() => voice.getSnapshot().recording !== null);
    try {
      // iOS held the app meanwhile: its next step comes an hour later.
      setSystemTime(new Date(Date.now() + 3_600_000));
      port.completeTranscription();
      expect(await sent).toBe("piece 0");
    } finally {
      setSystemTime();
    }
    expect(onText).toEqual([["piece 0", true]]);
    expect(voice.getSnapshot().phase).toBe("idle");
  });

  test("a failed piece can be retried and Done takes the remaining text", async () => {
    const { voice, port, onText, start } = setup();
    await start();
    speak(voice);
    port.failNext = true;
    await voice.done();
    const id = voice.getSnapshot().recordingId!;
    expect(voice.getSnapshot().phase).toBe("review");
    await voice.retry(0);
    await voice.done(false, true);
    expect(onText).toEqual([["retried", false]]);
    expect(voice.getSnapshot().phase).toBe("idle");
    expect(port.discards).toBe(0);
    expect(port.recordings.has(id)).toBe(true);
  });

  test("cancel finishes the recording without discarding it from Recent recordings", async () => {
    const { voice, port, start } = setup();
    await start();
    speak(voice);
    const id = voice.getSnapshot().recordingId!;
    await voice.cancel();
    expect(port.discards).toBe(0);
    expect(port.recordings.has(id)).toBe(true);
    expect(voice.getSnapshot().phase).toBe("idle");
  });

  test("an unfinished local recording is recovered and sent", async () => {
    const { port, voice } = setup();
    voiceLocal.begin("phone-recovery-test", 1);
    voiceLocal.piece("phone-recovery-test", 1, 0, encodeWav(new Int16Array(16_000).fill(1)));
    const recovered = await voiceLocal.recover();
    await voice.recover();
    expect(recovered).toContain("phone-recovery-test");
    expect(port.finishIds).toContain("phone-recovery-test");
    expect(port.recordings.has("phone-recovery-test")).toBe(true);
  });

  test("one the app was closed on is sent and ended at the next start", async () => {
    phone.writesLater = true;
    try {
      const { voice, port, start } = setup();
      port.away = true;
      await start();
      // Long enough for a piece to be cut.
      speak(voice, 40);
      const id = voice.getSnapshot().recordingId!;
      await until(kept(id));
      // iOS ended the app here; the line is there at the next start.
      const next = setup();
      await next.voice.recover();
      expect(next.voice.getSnapshot().recovered).toEqual([id]);
      expect([...next.port.taken.keys()]).toEqual([`${id} 0`]);
      expect(next.port.finishIds).toEqual([id]);
      expect([...files.keys()].filter((key) => key.includes(id))).toEqual([]);
    } finally {
      phone.writesLater = false;
    }
  });

  test("the words of one the app was closed on can be put in the box, once, when they are written out", async () => {
    const { voice, port, start } = setup();
    port.away = true;
    await start();
    speak(voice, 40);
    await until(kept(voice.getSnapshot().recordingId!));
    const next = setup();
    await next.voice.recover();
    expect(next.voice.getSnapshot().recovered).toHaveLength(1);
    expect(await next.voice.recoveredText()).toBe("piece 0");
    expect(next.voice.getSnapshot().recovered).toEqual([]);
  });

  test("what the line kept back goes once it is there again", async () => {
    const { voice, port, start } = setup();
    port.away = true;
    await start();
    speak(voice);
    const id = voice.getSnapshot().recordingId!;
    await voice.cancel();
    expect(port.finishIds).toEqual([]);
    port.away = false;
    port.linkBack();
    await until(() => port.finishIds.length > 0);
    expect(port.finishIds).toEqual([id]);
  });

  test("✕ with no line frees the box at once, and the next recording keeps its own sound", async () => {
    const { voice, port, onText, start } = setup();
    const line = Promise.withResolvers<void>();
    port.noLine = line.promise;
    await start();
    // Two pieces, and what is spoken since.
    speak(voice, 70);
    const first = voice.getSnapshot().recordingId;
    const cancelled = voice.cancel();
    expect(voice.getSnapshot().phase).toBe("idle");
    await start();
    speak(voice, 2);
    const second = voice.getSnapshot().recordingId;
    port.noLine = null;
    line.resolve();
    await cancelled;
    // It goes on, and none of the first one's pieces went up as its own.
    expect(voice.getSnapshot()).toMatchObject({ phase: "recording", recordingId: second });
    expect([...port.taken.keys()].every((piece) => piece.startsWith(`${first} `))).toBe(true);
    expect(port.finishIds).toEqual([first!]);
    await voice.done();
    expect(onText).toEqual([["piece 0", false]]);
    expect(port.taken.has(`${second} 0`)).toBe(true);
  });

  test("a recording cancelled while it waits for the line puts nothing in the next one's box", async () => {
    const { voice, port, onText, start } = setup();
    const line = Promise.withResolvers<void>();
    port.noLine = line.promise;
    await start();
    speak(voice, 2);
    const sent = voice.done(true);
    expect(voice.getSnapshot().phase).toBe("finishing");
    await voice.cancel();
    await start();
    const second = voice.getSnapshot().recordingId;
    port.noLine = null;
    line.resolve();
    expect(await sent).toBeNull();
    expect(onText).toEqual([]);
    expect(voice.getSnapshot()).toMatchObject({ phase: "recording", recordingId: second });
    await voice.cancel();
  });

  test("pieces an earlier version left on the phone still get to the server, the same sound", async () => {
    const wav = encodeWav(new Int16Array(16_000).fill(9));
    const old = (index: number) =>
      JSON.stringify({ index, wav: Buffer.from(wav).toString("base64") });
    const at = "documents/voice-recordings/phone-old";
    files.set(`${at}.recording.json`, JSON.stringify({ id: "phone-old", startedAt: 1, kept: 1 }));
    files.set(`${at}.piece.00000.json`, old(0));
    files.set(`${at}.partial.json`, old(1));
    const { voice, port } = setup();
    await voice.recover();
    expect([...port.taken.keys()]).toEqual(["phone-old 0", "phone-old 1"]);
    for (const bytes of port.taken.values()) expect(bytes).toEqual(wav);
    expect(port.finishIds).toEqual(["phone-old"]);
  });
});
