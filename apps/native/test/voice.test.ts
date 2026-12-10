import { beforeEach, describe, expect, mock, test, vi } from "bun:test";

const files = new Map<string, string>();
class FakeFile {
  readonly name: string;
  readonly key: string;
  constructor(parent: FakeDirectory, name: string) { this.name = name; this.key = `${parent.name}/${name}`; }
  get exists(): boolean { return files.has(this.key); }
  textSync(): string { return files.get(this.key) ?? ""; }
  write(text: string): void { files.set(this.key, text); }
  delete(): void { files.delete(this.key); }
}
class FakeDirectory {
  readonly name: string;
  constructor(_parent: unknown, name: string) { this.name = name; }
  get exists(): boolean { return [...files.keys()].some((key) => key.startsWith(`${this.name}/`)); }
  create(): void {}
  list(): FakeFile[] { return [...files.keys()].filter((key) => key.startsWith(`${this.name}/`)).map((key) => new FakeFile(this, key.slice(this.name.length + 1))); }
}
mock.module("expo-file-system", () => ({ Directory: FakeDirectory, File: FakeFile, Paths: { document: "documents" } }));
mock.module("expo-audio", () => ({
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: async () => undefined,
}));
mock.module("react-native", () => ({ Linking: { openSettings: async () => undefined } }));

// The modules are loaded after the Bun fakes are registered, so native APIs stay out of these session tests.
const { NativeVoice } = await import("../src/voice");
const { voiceLocal } = await import("../src/voiceLocal");

type Piece = { index: number; state: "stored" | "transcribing" | "done" | "failed"; ms: number; text?: string };
type Recording = { id: string; startedAt: number; pieceCount?: number; pieces: Piece[]; text: string };

class FakePort {
  readonly recordings = new Map<string, Recording>();
  readonly uploadIds: string[] = [];
  readonly finishIds: string[] = [];
  discards = 0;
  failNext = false;
  holdTranscription = false;
  readonly listed = Promise.withResolvers<void>();
  async putPiece(args: { recordingId: string; startedAt: number; index: number }) {
    this.uploadIds.push(args.recordingId);
    const current = this.recordings.get(args.recordingId) ?? { id: args.recordingId, startedAt: args.startedAt, pieces: [], text: "" };
    current.pieces[args.index] = { index: args.index, state: "stored", ms: 12_000 };
    this.recordings.set(args.recordingId, current);
    return { complete: true, received: 0 };
  }
  async finish(args: { recordingId: string; pieceCount: number }) {
    this.finishIds.push(args.recordingId);
    const current = this.recordings.get(args.recordingId) ?? { id: args.recordingId, startedAt: Date.now(), pieces: [], text: "" };
    current.pieceCount = args.pieceCount;
    current.pieces = Array.from({ length: args.pieceCount }, (_, index): Piece => {
      const state: Piece["state"] = this.holdTranscription ? "transcribing" : this.failNext ? "failed" : "done";
      return { index, state, ms: 12_000, ...(this.holdTranscription || this.failNext ? {} : { text: `piece ${index}` }) };
    });
    this.failNext = false;
    current.text = current.pieces.filter((piece) => piece.state === "done").map((piece) => piece.text).join(" ");
    this.recordings.set(args.recordingId, current);
    return current;
  }
  async list() { this.listed.resolve(); return { recordings: [...this.recordings.values()] }; }
  async retry(args: { recordingId: string; index: number }) {
    const recording = this.recordings.get(args.recordingId)!;
    recording.pieces[args.index] = { index: args.index, state: "done", ms: 12_000, text: "retried" };
    recording.text = recording.pieces.map((piece) => piece.text ?? "").filter(Boolean).join(" ");
    return recording;
  }
  completeTranscription(): void {
    for (const recording of this.recordings.values()) {
      recording.pieces = recording.pieces.map((piece): Piece => ({ ...piece, state: "done", text: `piece ${piece.index}` }));
      recording.text = recording.pieces.map((piece) => piece.text).join(" ");
    }
  }
  async discard(args: { recordingId: string }) { this.discards++; this.recordings.delete(args.recordingId); return {}; }
  readonly traces: Array<{ marks: Record<string, number>; supported: string[] }> = [];
  async reportClientTrace(trace: { marks: Record<string, number>; supported: string[] }) { this.traces.push(trace); return {}; }
}
class FakeStream {
  starts = 0;
  stops = 0;
  async start() { this.starts++; }
  onStop: (() => void) | null = null;
  stop() { this.stops++; this.onStop?.(); }
}

function setup() {
  const port = new FakePort();
  const client = {
    port: () => port,
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
  } as never;
  const voice = new NativeVoice(client);
  const stream = new FakeStream();
  voice.setStream(stream);
  const onText: Array<[string, boolean]> = [];
  return { port, voice, stream, onText, start: () => voice.start("chat", (text, send) => onText.push([text, send])) };
}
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
  return Float32Array.from({ length: 1600 }, (_, i) => amplitude * Math.sin((2 * Math.PI * 220 * i) / 16_000));
}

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
      const { voice, port, start } = setup();
      await start();
      speak(voice);
      port.holdTranscription = true;
      const finishing = voice.done();
      await port.listed.promise;
      expect(voice.getSnapshot().phase).toBe("finishing");
      port.completeTranscription();
      vi.advanceTimersByTime(500);
      await finishing;
      expect(voice.getSnapshot().phase).toBe("idle");
    } finally {
      vi.useRealTimers();
    }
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
    voiceLocal.piece("phone-recovery-test", 1, 0, new Int16Array(16_000).fill(1));
    const recovered = await voiceLocal.recover();
    await voice.recover();
    expect(recovered).toContain("phone-recovery-test");
    expect(port.finishIds).toContain("phone-recovery-test");
    expect(port.recordings.has("phone-recovery-test")).toBe(true);
  });
});
