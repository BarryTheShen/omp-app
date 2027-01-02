import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  MAX_FILE_CHUNK_BYTES,
  type SpeechRecording,
  type SpeechSettingsRead,
  SpeechToTextPort,
} from "@omp-app/contracts";
import {
  type AudioStreamBuffer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from "expo-audio";
import { Linking } from "react-native";
import { follow } from "../../ui/src/follow";
import { loudness, loudnessDb } from "../../ui/src/voice/capture";
import { PieceCutter } from "../../ui/src/voice/cutter";
import { encodeWav, RATE, Resampler } from "../../ui/src/voice/wav";
import { toBase64 } from "./utf8";
import { type KeptRecording, voiceLocal } from "./voiceLocal";

export interface MicStream {
  start(): Promise<void>;
  stop(): void;
}
export type VoicePhase =
  | "idle"
  | "starting"
  | "recording"
  | "paused"
  | "stopped"
  | "finishing"
  | "review"
  | "error";

/** The box a recording is for. */
export interface VoiceOwner {
  /** The same for every screen of one chat or thread, and another for each; a new chat's changes once it has its id. */
  readonly key: () => string;
  /** What it is called, for the other boxes (`RecordingElsewhere`). */
  readonly title: string;
}

export interface VoiceSnapshot {
  readonly phase: VoicePhase;
  readonly recordingId: string | null;
  readonly owner: VoiceOwner | null;
  readonly ms: number;
  readonly level: number;
  readonly pieces: number;
  readonly unsent: number;
  readonly recording: SpeechRecording | null;
  readonly error: string | null;
  readonly recovered: readonly string[];
}

const IDLE: VoiceSnapshot = {
  phase: "idle",
  recordingId: null,
  owner: null,
  ms: 0,
  level: 0,
  pieces: 0,
  unsent: 0,
  recording: null,
  error: null,
  recovered: [],
};
/** How long ✓ on the recordings the app was closed on waits for their text before it says so; it can be pressed again. */
const WRITING_MS = 120_000;
/** While a recording's text is waited for: how often what came is looked at, and at which of the looks it is asked for. */
const LOOK_MS = 500;
const LIST_EVERY = 4;
const MIN_PIECE = Math.round(RATE * 0.3);

function failureWords(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : String(failure);
  if (/permission|denied|not allowed/i.test(message))
    return "This app is not allowed to use the microphone. Allow it in Settings.";
  if (/not found|no device/i.test(message)) return "No microphone was found.";
  return `Could not start the microphone. ${asSentence(message)}`;
}

/**
 * The loudness the phone's level line spans, in dB: narrower than the browser's (-58 to -12), whose microphone evens
 * the voice out. On the phone, speech on the browser's scale still filled too little of the line (the owner,
 * 2026-12-10); here -38 dB is half the height and -24 dB all of it, while room noise below -52 dB draws nothing.
 */
const PHONE_QUIET_DB = -52;
const PHONE_LOUD_DB = -24;

/** The middle and loud end of a recording's blocks above the noise, in whole dB, for the `voice-level` report. */
function levelSpread(
  counts: readonly number[],
): { p50: number; p90: number; blocks: number } | null {
  const blocks = counts.reduce((sum, count) => sum + count, 0);
  if (blocks === 0) return null;
  const at = (share: number) => {
    let seen = 0;
    for (let db = 0; db < counts.length; db++) {
      seen += counts[db] ?? 0;
      if (seen >= share * blocks) return db - LEVEL_FLOOR;
    }
    return counts.length - 1 - LEVEL_FLOOR;
  };
  return { p50: at(0.5), p90: at(0.9), blocks };
}
/** Blocks quieter than this (dB) are not counted in the report. */
const LEVEL_FLOOR = 70;

const unsentIn = (recordings: readonly KeptRecording[]): number =>
  recordings.reduce((sum, { pieces }) => sum + pieces.length, 0);

/** One recording, with durable local pieces sent to the server as they are cut. */
export class NativeVoice {
  readonly #client: AppClient;
  #stream: MicStream | null = null;
  #snapshot: VoiceSnapshot = IDLE;
  readonly #listeners = new Set<() => void>();
  #id = "";
  #startedAt = 0;
  #resampler: Resampler | null = null;
  /** This recording's blocks by loudness, one count per whole dB from -70 to 0 (`levelSpread`). */
  #levels: number[] = [];
  #cutter = new PieceCutter();
  #pieces = 0;
  #sending: Promise<void> = Promise.resolve();
  #onText: ((text: string, send: boolean) => void) | null = null;
  #ticker: ReturnType<typeof setInterval> | null = null;
  #partialTimer: ReturnType<typeof setInterval> | null = null;
  #recordedMs = 0;
  #since = 0;
  #ended = false;
  #draining: Promise<void> = Promise.resolve();

  constructor(client: AppClient) {
    this.#client = client;
    void this.recover();
    // What the line kept back goes once it is there again, not only at the next start.
    client.onOutage(() => void this.#drain());
    follow<SpeechRecording>(client.subscribe(SpeechToTextPort, "recording"), (recording) => {
      if (recording.id === this.#snapshot.recordingId) this.#set({ recording });
    });
  }
  setStream(stream: MicStream | null): void {
    this.#stream = stream;
  }
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly getSnapshot = (): VoiceSnapshot => this.#snapshot;
  readonly levelNow = (): number =>
    this.#snapshot.phase === "recording" ? this.#snapshot.level : 0;

  async recover(): Promise<void> {
    const recovered = await voiceLocal.recover();
    if (recovered.length) this.#set({ recovered });
    await this.#drain();
  }

  async start(owner: VoiceOwner, onText: (text: string, send: boolean) => void): Promise<void> {
    if (!["idle", "error"].includes(this.#snapshot.phase)) return;
    if (this.#snapshot.phase === "error" && this.#snapshot.recordingId !== null) void this.#end();
    this.#id = `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    this.#startedAt = Date.now();
    this.#recordedMs = 0;
    this.#pieces = 0;
    this.#ended = false;
    this.#cutter = new PieceCutter();
    this.#resampler = null;
    this.#onText = onText;
    this.#set({
      ...IDLE,
      recovered: this.#snapshot.recovered,
      phase: "starting",
      recordingId: this.#id,
      owner,
    });
    void voiceLocal.begin(this.#id, this.#startedAt);
    await this.#openMic();
  }
  async resume(): Promise<void> {
    if (this.#snapshot.phase !== "paused" && this.#snapshot.phase !== "stopped") return;
    this.#set({ phase: "starting" });
    await this.#openMic();
  }
  pause(): void {
    this.#stopMic("paused");
  }
  stopped(): void {
    this.#stopMic("stopped");
  }

  readonly take = (buffer: AudioStreamBuffer): void => {
    if (this.#snapshot.phase !== "recording") return;
    this.#resampler ??= new Resampler(buffer.sampleRate);
    const raw = new Float32Array(buffer.data);
    // The level on the web's scale (dB, as the ear hears it): divided straight by a loud level, speech at -30 dB drew
    // a sixth of the height and the line barely moved however loud it was (the owner's phone, 2026-12-09).
    if (raw.length > 0) {
      const db = loudnessDb(raw);
      this.#set({ level: loudness(raw, PHONE_QUIET_DB, PHONE_LOUD_DB) });
      if (db >= -LEVEL_FLOOR) {
        const at = Math.min(LEVEL_FLOOR, Math.round(db) + LEVEL_FLOOR);
        this.#levels[at] = (this.#levels[at] ?? 0) + 1;
      }
    }
    this.#takeSamples(this.#resampler.push(raw));
  };
  #takeSamples(samples: Int16Array): void {
    if (samples.length === 0) return;
    for (const piece of this.#cutter.push(samples)) this.#sendPiece(piece);
  }
  #sendPiece(samples: Int16Array): void {
    if (samples.length < MIN_PIECE) return;
    const index = this.#pieces++;
    const wav = encodeWav(samples);
    // Its own recording's: when its turn comes, another one may be under way.
    const [id, startedAt] = [this.#id, this.#startedAt];
    void voiceLocal.piece(id, startedAt, index, wav);
    this.#set({ pieces: this.#pieces });
    this.#sending = this.#sending
      .then(() => this.#uploadPiece(id, startedAt, index, wav))
      .catch(async () => this.#set({ unsent: unsentIn(await voiceLocal.pending()) }));
  }
  #stopMic(next: "paused" | "stopped"): void {
    if (this.#snapshot.phase !== "recording") return;
    this.#recordedMs += Date.now() - this.#since;
    this.#stream?.stop();
    clearInterval(this.#ticker ?? undefined);
    clearInterval(this.#partialTimer ?? undefined);
    this.#ticker = null;
    this.#partialTimer = null;
    this.#sendPiece(this.#cutter.flush());
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
      () => undefined,
    );
    this.#set({ phase: next, ms: this.#recordedMs, level: 0 });
    // How loud the owner's voice reached the microphone, to keep the line's range right (`voice-level` in the log).
    const spread = levelSpread(
      Array.from({ length: LEVEL_FLOOR + 1 }, (_, db) => this.#levels[db] ?? 0),
    );
    this.#levels = [];
    if (spread !== null)
      this.#client.noteTrace({
        // Below full scale, as a trace's marks are never negative: 38 is -38 dB.
        marks: { p50_below_db: -spread.p50, p90_below_db: -spread.p90, blocks: spread.blocks },
        gaps: [],
        supported: ["voice-level", "native"],
      });
  }
  async #openMic(): Promise<void> {
    const stream = this.#stream;
    if (stream === null) {
      this.#set({ phase: "error", error: "No microphone is available." });
      return;
    }
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error("permission denied");
      if (this.#snapshot.phase !== "starting") return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (this.#snapshot.phase !== "starting") return;
      await stream.start();
      if (this.#snapshot.phase !== "starting") {
        stream.stop();
        return;
      }
      this.#since = Date.now();
      this.#set({ phase: "recording", error: null });
      this.#ticker = setInterval(
        () => this.#set({ ms: this.#recordedMs + Date.now() - this.#since }),
        250,
      );
      this.#partialTimer = setInterval(
        () => void voiceLocal.partial(this.#id, this.#pieces, encodeWav(this.#cutter.peek())),
        5_000,
      );
    } catch (failure) {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
        () => undefined,
      );
      this.#set({ phase: "error", error: failureWords(failure) });
    }
  }

  async done(send = false, anyway = false): Promise<string | null> {
    const id = this.#snapshot.recordingId;
    if (id === null || this.#snapshot.phase === "finishing") return null;
    const ending = this.#end();
    const pieces = this.#pieces;
    this.#set({ phase: "finishing" });
    await ending;
    const recording = await this.#waitForText(id, pieces);
    // Cancelled while it was written out: another one may be under way.
    if (this.#snapshot.recordingId !== id) return null;
    const failed = recording?.pieces.some((piece) => piece.state === "failed") ?? false;
    if (failed && !anyway) {
      this.#set({ phase: "review", recording });
      return null;
    }
    const text = recording?.text ?? "";
    this.#reset();
    this.#onText?.(text, send);
    return text;
  }
  /** The box is free at once; what was said goes to Recent recordings, with no line as soon as there is one. */
  async cancel(): Promise<void> {
    const ending =
      this.#snapshot.recordingId !== null && !this.#ended ? this.#end() : Promise.resolve();
    this.#reset();
    await ending;
  }
  async retry(index: number): Promise<void> {
    const id = this.#snapshot.recordingId;
    if (id === null) return;
    const recording = await this.#client.port(SpeechToTextPort).retry({ recordingId: id, index });
    this.#set({ recording });
  }
  async deleteRecording(id: string): Promise<void> {
    await this.#client.port(SpeechToTextPort).discard({ recordingId: id });
    await voiceLocal.remove(id);
  }
  /** The text of the recordings the app was closed on, once it is written out; they stay in Recent recordings. */
  async recoveredText(): Promise<string> {
    const { recovered } = this.#snapshot;
    const deadline = Date.now() + WRITING_MS;
    while (Date.now() < deadline) {
      await this.#drain();
      const listed = await this.#client
        .port(SpeechToTextPort)
        .list({})
        .then(({ recordings }) => recordings.filter(({ id }) => recovered.includes(id)))
        .catch(() => []);
      const written = ({ pieceCount, pieces }: SpeechRecording): boolean =>
        pieceCount !== undefined &&
        pieces.length >= pieceCount &&
        pieces.every(({ state }) => state === "done" || state === "failed");
      if (listed.length === recovered.length && listed.every(written)) {
        this.dismissRecovered();
        return listed
          .toSorted((a, b) => a.startedAt - b.startedAt)
          .map(({ text }) => text)
          .filter((text) => text !== "")
          .join(" ");
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("The transcription took too long. The text will be in Recent recordings.");
  }
  dismissRecovered(): void {
    this.#set({ recovered: [] });
  }
  async openSettings(): Promise<void> {
    await Linking.openSettings();
  }
  #end(): Promise<void> {
    if (this.#ended) return this.#sending;
    this.#ended = true;
    if (this.#snapshot.phase === "recording") {
      this.#recordedMs += Date.now() - this.#since;
      this.#stream?.stop();
    }
    clearInterval(this.#ticker ?? undefined);
    clearInterval(this.#partialTimer ?? undefined);
    this.#ticker = null;
    this.#partialTimer = null;
    this.#sendPiece(this.#cutter.flush());
    void voiceLocal.end(this.#id, this.#startedAt, this.#pieces);
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
      () => undefined,
    );
    return this.#sending.then(() => this.#drain());
  }
  /**
   * Waits until the server has every piece written out, however long: the phone may be locked right after ✓, or the line
   * be away, and the words belong in the box all the same. ✕ ends the wait and leaves them in Recent recordings.
   */
  async #waitForText(id: string, count: number): Promise<SpeechRecording | null> {
    if (count === 0) return null;
    const written = (recording: SpeechRecording | null): recording is SpeechRecording =>
      recording !== null &&
      recording.pieces.length >= count &&
      recording.pieces.every((piece) => piece.state === "done" || piece.state === "failed");
    for (let looks = 0; ; looks++) {
      if (written(this.#snapshot.recording)) return this.#snapshot.recording;
      await this.#drain();
      if (this.#snapshot.recordingId !== id) return null;
      // Its events bring it; the list, which has every recording kept, says what they missed.
      if (looks % LIST_EVERY === 0) {
        const recording = await this.#client
          .port(SpeechToTextPort)
          .list({})
          .then((result) => result.recordings.find((each) => each.id === id) ?? null)
          .catch(() => null);
        if (this.#snapshot.recordingId !== id) return null;
        if (recording !== null) this.#set({ recording });
        if (written(recording)) return recording;
      }
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      if (this.#snapshot.recordingId !== id) return null;
    }
  }
  async #uploadPiece(id: string, startedAt: number, index: number, wav: Uint8Array): Promise<void> {
    const port = this.#client.port(SpeechToTextPort);
    let offset = 0;
    while (offset < wav.length) {
      const chunk = wav.subarray(offset, offset + MAX_FILE_CHUNK_BYTES);
      const result = await port.putPiece({
        recordingId: id,
        startedAt,
        index,
        offset,
        data: toBase64(chunk),
        size: wav.length,
      });
      if (result.complete) break;
      offset = result.received > offset ? result.received : offset + chunk.length;
    }
    await voiceLocal.removePiece(id, index);
  }
  async #drain(): Promise<void> {
    this.#draining = this.#draining
      .then(async () => {
        const pending = await voiceLocal.pending();
        if (this.#snapshot.recordingId !== null) this.#set({ unsent: unsentIn(pending) });
        for (const recording of pending) {
          for (const piece of recording.pieces) {
            const wav = await voiceLocal.pieceBytes(piece);
            if (wav !== null)
              await this.#uploadPiece(recording.id, recording.startedAt, piece.index, wav);
          }
          if (recording.pieceCount !== undefined) {
            await this.#client
              .port(SpeechToTextPort)
              .finish({ recordingId: recording.id, pieceCount: recording.pieceCount });
            await voiceLocal.remove(recording.id);
          }
        }
        if (this.#snapshot.recordingId !== null) this.#set({ unsent: 0 });
      })
      .catch(() => undefined);
    return this.#draining;
  }
  #reset(): void {
    clearInterval(this.#ticker ?? undefined);
    clearInterval(this.#partialTimer ?? undefined);
    this.#ticker = null;
    this.#partialTimer = null;
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
      () => undefined,
    );
    this.#set({ ...IDLE, recovered: this.#snapshot.recovered });
  }
  #set(change: Partial<VoiceSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of this.#listeners) listener();
  }
}

/** Whether the recording under way is `owner`'s. */
export const recordsFor = (snapshot: VoiceSnapshot, owner: VoiceOwner): boolean =>
  snapshot.phase !== "idle" && snapshot.owner?.key() === owner.key();

const sessions = new WeakMap<AppClient, NativeVoice>();
export function voiceFor(client: AppClient): NativeVoice {
  let session = sessions.get(client);
  if (session === undefined) {
    session = new NativeVoice(client);
    sessions.set(client, session);
  }
  return session;
}
/** Whether a recording is under way, or still being written out: a reload would take its words from the box. */
export const recordingUnderWay = (client: AppClient): boolean =>
  (sessions.get(client)?.getSnapshot().phase ?? "idle") !== "idle";
export function voiceUsable(read: SpeechSettingsRead | null): boolean {
  return read?.settings.enabled === true && read.settings.servers.length > 0;
}
