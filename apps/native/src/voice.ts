/**
 * Voice input on the phone, as the web app's (`apps/ui/src/voice/session.ts`, V259): the microphone's sound, made 16
 * kHz mono and cut into pieces at pauses (the web's `Resampler` and `PieceCutter`), goes to the server piece by piece
 * while the person speaks; the server has each piece written out by the transcription server the person runs, and the
 * words come back to the box that started the recording when every piece is in. One recording at a time on the phone.
 * The microphone's stream is `expo-audio`'s, held by `VoiceHost` (a stream is made only by its hook).
 */
import type { AppClient } from "@omp-app/client";
import {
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
import { follow } from "../../ui/src/follow";
import { PieceCutter } from "../../ui/src/voice/cutter";
import { encodeWav, Resampler } from "../../ui/src/voice/wav";
import { toBase64 } from "./utf8";

/** The microphone's stream, as `VoiceHost` holds it. */
export interface MicStream {
  start(): Promise<void>;
  stop(): void;
}

export type VoicePhase = "idle" | "recording" | "writing" | "failed";

export interface VoiceSnapshot {
  readonly phase: VoicePhase;
  /** The box the recording is for (`chat`, `workbench`, a thread's id). */
  readonly owner: string | null;
  /** How long it has been recording. */
  readonly ms: number;
  /** How loud the last moment was, 0 to 1, for the level bars. */
  readonly level: number;
  /** What went wrong, in words. */
  readonly problem: string | null;
}

const IDLE: VoiceSnapshot = { phase: "idle", owner: null, ms: 0, level: 0, problem: null };

/** How long the words may take to come back once the person stopped. */
const WRITING_MS = 120_000;

/** How loud a block is, 0 to 1 (its root mean square against a speaking voice's). */
function levelOf(samples: Int16Array): number {
  let sum = 0;
  for (const value of samples) sum += value * value;
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  return Math.min(1, rms / 6000);
}

export class NativeVoice {
  readonly #client: AppClient;
  #stream: MicStream | null = null;
  #snapshot: VoiceSnapshot = IDLE;
  readonly #listeners = new Set<() => void>();
  #id = "";
  #startedAt = 0;
  #resampler: Resampler | null = null;
  #cutter = new PieceCutter();
  #pieces = 0;
  /** The pieces' sending, one after another. */
  #sending: Promise<void> = Promise.resolve();
  #onText: ((text: string) => void) | null = null;
  #ticker: ReturnType<typeof setInterval> | null = null;

  constructor(client: AppClient) {
    this.#client = client;
  }

  /** `VoiceHost` hands over the microphone's stream (null when it goes). */
  setStream(stream: MicStream | null): void {
    this.#stream = stream;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceSnapshot => this.#snapshot;

  #set(next: Partial<VoiceSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...next };
    for (const listener of this.#listeners) listener();
  }

  /** Starts recording for `owner`; its words go to `onText` once written out. */
  async start(owner: string, onText: (text: string) => void): Promise<void> {
    if (this.#snapshot.phase === "recording" || this.#snapshot.phase === "writing") return;
    const stream = this.#stream;
    if (stream === null) return;
    try {
      const allowed = await requestRecordingPermissionsAsync();
      if (!allowed.granted) {
        this.#set({
          ...IDLE,
          phase: "failed",
          owner,
          problem: "The microphone is not allowed: Settings → omp.",
        });
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      // Hermes has no `crypto.randomUUID`: the time and a random part, in the letters a recording's id takes.
      this.#id = `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      this.#startedAt = Date.now();
      this.#resampler = null;
      this.#cutter = new PieceCutter();
      this.#pieces = 0;
      this.#sending = Promise.resolve();
      this.#onText = onText;
      this.#set({ phase: "recording", owner, ms: 0, level: 0, problem: null });
      this.#ticker = setInterval(() => this.#set({ ms: Date.now() - this.#startedAt }), 250);
      await stream.start();
    } catch (failure) {
      this.#end();
      this.#set({ ...IDLE, phase: "failed", owner, problem: `No recording: ${String(failure)}` });
    }
  }

  /** A block of the microphone's sound (`VoiceHost`'s `onBuffer`). */
  readonly take = (buffer: AudioStreamBuffer): void => {
    if (this.#snapshot.phase !== "recording") return;
    this.#resampler ??= new Resampler(buffer.sampleRate);
    const samples = this.#resampler.push(new Float32Array(buffer.data));
    this.#set({ level: levelOf(samples) });
    for (const piece of this.#cutter.push(samples)) this.#send(piece);
  };

  #send(samples: Int16Array): void {
    if (samples.length === 0) return;
    const index = this.#pieces++;
    const wav = encodeWav(samples);
    const recordingId = this.#id;
    const startedAt = this.#startedAt;
    const port = this.#client.port(SpeechToTextPort);
    this.#sending = this.#sending.then(async () => {
      let offset = 0;
      while (offset < wav.length) {
        const chunk = wav.subarray(offset, offset + MAX_FILE_CHUNK_BYTES);
        const result = await port.putPiece({
          recordingId,
          startedAt,
          index,
          offset,
          data: toBase64(chunk),
          size: wav.length,
        });
        if (result.complete) break;
        offset = result.received > offset ? result.received : offset + chunk.length;
      }
    });
  }

  /** Stops recording: the last piece goes, and the words come back to the box when every piece is written out. */
  async stop(): Promise<void> {
    if (this.#snapshot.phase !== "recording") return;
    this.#stream?.stop();
    this.#end();
    this.#send(this.#cutter.flush());
    const owner = this.#snapshot.owner;
    const onText = this.#onText;
    const id = this.#id;
    const count = this.#pieces;
    if (count === 0) {
      this.#set(IDLE);
      return;
    }
    this.#set({ phase: "writing", level: 0 });
    const port = this.#client.port(SpeechToTextPort);
    try {
      await this.#sending;
      const done = (recording: SpeechRecording): boolean =>
        recording.id === id &&
        recording.pieceCount === count &&
        recording.pieces.length === count &&
        recording.pieces.every((piece) => piece.state === "done" || piece.state === "failed");
      const words = await new Promise<SpeechRecording>((resolve, reject) => {
        const timer = setTimeout(() => {
          stopFollowing();
          reject(new Error("the words did not come back in time"));
        }, WRITING_MS);
        const stopFollowing = follow(
          this.#client.subscribe(SpeechToTextPort, "recording"),
          (recording) => {
            if (!done(recording)) return;
            clearTimeout(timer);
            stopFollowing();
            resolve(recording);
          },
        );
        port.finish({ recordingId: id, pieceCount: count }).then(
          (recording) => {
            if (!done(recording)) return;
            clearTimeout(timer);
            stopFollowing();
            resolve(recording);
          },
          (failure: unknown) => {
            clearTimeout(timer);
            stopFollowing();
            reject(failure);
          },
        );
      });
      const failed = words.pieces.filter((piece) => piece.state === "failed").length;
      onText?.(words.text);
      this.#set(
        failed === 0
          ? IDLE
          : {
              ...IDLE,
              phase: "failed",
              owner,
              problem: `${failed} part of it could not be written out (Settings → App → Voice input).`,
            },
      );
    } catch (failure) {
      this.#set({
        ...IDLE,
        phase: "failed",
        owner,
        problem: `Not written out: ${failure instanceof Error ? failure.message : String(failure)}`,
      });
    }
  }

  /** Stops recording and throws it away. */
  cancel(): void {
    if (this.#snapshot.phase === "recording") this.#stream?.stop();
    this.#end();
    const id = this.#id;
    if (this.#pieces > 0)
      void this.#sending
        .then(() => this.#client.port(SpeechToTextPort).discard({ recordingId: id }))
        .catch(() => undefined);
    this.#set(IDLE);
  }

  /** Puts a problem away. */
  dismiss(): void {
    if (this.#snapshot.phase === "failed") this.#set(IDLE);
  }

  #end(): void {
    if (this.#ticker !== null) clearInterval(this.#ticker);
    this.#ticker = null;
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
      () => undefined,
    );
  }
}

const sessions = new WeakMap<AppClient, NativeVoice>();

/** The phone's one voice session for this server. */
export function voiceFor(client: AppClient): NativeVoice {
  let session = sessions.get(client);
  if (session === undefined) {
    session = new NativeVoice(client);
    sessions.set(client, session);
  }
  return session;
}

/** Whether voice input is on and has a server to write the words out (the web's `useVoiceAvailable`). */
export function voiceUsable(read: SpeechSettingsRead | null): boolean {
  return read?.settings.enabled === true && read.settings.servers.length > 0;
}
