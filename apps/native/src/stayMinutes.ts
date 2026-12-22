/** How long the app may stay connected after its person leaves it (`stayConnected.ts`), as Settings offers it. */

/** Minutes; 0: not at all, null: until iOS ends the app. */
export type StayMinutes = number | null;

export const STAY_CHOICES: readonly { readonly minutes: StayMinutes; readonly label: string }[] = [
  { minutes: 0, label: "Off" },
  { minutes: 10, label: "10 min" },
  { minutes: 30, label: "30 min" },
  { minutes: null, label: "Always" },
];
export const STAY_BY_DEFAULT: StayMinutes = 10;

/** A kept choice, or the default for one that is none of `STAY_CHOICES` (an older or a damaged file). */
export function stayFrom(kept: unknown): StayMinutes {
  const known = STAY_CHOICES.find((each) => each.minutes === kept);
  return known === undefined ? STAY_BY_DEFAULT : known.minutes;
}

/** Whether the app, left at `leftAt`, stays connected at `now` (both ms since the epoch). */
export function stillStays(minutes: StayMinutes, leftAt: number, now: number): boolean {
  return minutes === null || now - leftAt < minutes * 60_000;
}

/**
 * `seconds` of silence as a WAV file: 8,000 one-byte samples a second, one channel, the least iOS plays. A one-byte
 * sample is unsigned, so silence is its middle, 128.
 */
export function silentWav(seconds: number): Uint8Array {
  const RATE = 8_000;
  const samples = seconds * RATE;
  const bytes = new Uint8Array(44 + samples).fill(128);
  const view = new DataView(bytes.buffer);
  const words = (at: number, text: string) => {
    for (let n = 0; n < text.length; n += 1) view.setUint8(at + n, text.charCodeAt(n));
  };
  words(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  words(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // one channel
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE, true); // bytes a second
  view.setUint16(32, 1, true); // bytes a sample
  view.setUint16(34, 8, true); // bits a sample
  words(36, "data");
  view.setUint32(40, samples, true);
  return bytes;
}
