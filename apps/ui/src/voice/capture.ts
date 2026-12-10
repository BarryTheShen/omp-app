import { PieceCutter } from "./cutter";
import { Resampler } from "./wav";

export interface CaptureEvents {
  /** A piece was cut (16 kHz samples), at a pause or at 30 s. */
  readonly onPiece: (samples: Int16Array) => void;
  /**
   * The microphone stopped without being asked (iOS mutes a web app's in the background or when the phone locks, a
   * headset was unplugged): what was captured since the last piece is in `rest`.
   */
  readonly onStopped: (rest: Int16Array) => void;
}

export interface Capture {
  /** Ends the capture; gives back what was captured since the last piece. */
  stop(): Int16Array;
  /** What was captured since the last piece, the capture going on: saved every few seconds. */
  peek(): Int16Array;
  /**
   * How loud it is now, 0 (silence) to 1 (loud speech): the last ~20 ms the microphone heard, read when asked, so the
   * level line can draw every frame (`LevelLine`).
   */
  level(): number;
}

/** The loudness the level line spans, in dB of the signal's RMS: quieter is silence, louder is full height. */
const QUIET_DB = -58;
const LOUD_DB = -12;

/** A block's loudness in dB of its RMS; -Infinity for silence. */
export function loudnessDb(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += (samples[i] ?? 0) ** 2;
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  return rms <= 0 ? Number.NEGATIVE_INFINITY : 20 * Math.log10(rms);
}

/** A block's loudness, 0 to 1, on the dB scale the ear hears (`quiet` to `loud`, the browser's by default). */
export function loudness(samples: Float32Array, quiet = QUIET_DB, loud = LOUD_DB): number {
  const db = loudnessDb(samples);
  return Math.min(1, Math.max(0, (db - quiet) / (loud - quiet)));
}

/** Whether this browser can capture at all: a secure page with a microphone API and audio worklets. */
export function canCapture(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof AudioWorkletNode !== "undefined"
  );
}

/**
 * Starts the microphone (asking for it the first time): its samples go through an audio worklet to the page, are
 * brought to 16 kHz and cut into pieces (`PieceCutter`). Echo cancelling, noise suppression and gain control are the
 * browser's, as for a call.
 */
export async function startCapture(events: CaptureEvents): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const context = new AudioContext();
  try {
    await context.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
    if (context.state === "suspended") await context.resume();
  } catch (failure) {
    for (const track of stream.getTracks()) track.stop();
    void context.close();
    throw failure;
  }
  const source = context.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(context, "omp-pcm-tap");
  // The level, apart from the pieces: the worklet hands over 4096 samples at a time (85 ms at 48 kHz), too late and
  // too seldom for a level that follows the voice; an analyser holds the newest samples, read every frame.
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const recent = new Float32Array(analyser.fftSize);
  const resampler = new Resampler(context.sampleRate);
  const cutter = new PieceCutter();
  let ended = false;
  tap.port.onmessage = (message: MessageEvent<Float32Array>) => {
    if (ended) return;
    for (const piece of cutter.push(resampler.push(message.data))) events.onPiece(piece);
  };
  source.connect(tap);
  source.connect(analyser);
  const end = (): Int16Array => {
    if (ended) return new Int16Array(0);
    ended = true;
    tap.port.onmessage = null;
    source.disconnect();
    tap.disconnect();
    analyser.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close();
    return cutter.flush();
  };
  const [track] = stream.getAudioTracks();
  const stopped = (): void => {
    if (!ended) events.onStopped(end());
  };
  track?.addEventListener("ended", stopped);
  track?.addEventListener("mute", stopped);
  return {
    stop: end,
    peek: () => cutter.peek(),
    level: () => {
      if (ended) return 0;
      analyser.getFloatTimeDomainData(recent);
      return loudness(recent);
    },
  };
}
