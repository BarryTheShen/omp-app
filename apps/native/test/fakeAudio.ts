/**
 * One stand-in for expo-audio, for every test that needs it: Bun keeps the first stand-in's export names for the whole
 * run (`fakeReactNative.ts`).
 */
import { mock } from "bun:test";

interface Status {
  playing: boolean;
  isLoaded: boolean;
  didJustFinish: boolean;
  error: string | null;
}

/** A sound player that says what it was told, and is told what iOS would do with it (`finish`, `tell`). */
export class FakePlayer {
  playing = false;
  removed = false;
  plays = 0;
  listener: ((status: Status) => void) | null = null;
  readonly source: { uri: string };
  constructor(source: { uri: string }) {
    this.source = source;
  }
  addListener(_event: string, listener: (status: Status) => void) {
    this.listener = listener;
    return {
      remove: () => {
        this.listener = null;
      },
    };
  }
  play() {
    this.playing = true;
    this.plays += 1;
    this.tell({});
  }
  pause() {
    this.playing = false;
    this.tell({});
  }
  remove() {
    this.removed = true;
  }
  async seekTo(_seconds: number) {}
  tell(status: Partial<Status>) {
    this.listener?.({
      playing: this.playing,
      isLoaded: true,
      didJustFinish: false,
      error: null,
      ...status,
    });
  }
  /** The stretch played to its end. */
  async finish() {
    this.playing = false;
    this.tell({ didJustFinish: true });
    await Promise.resolve();
    await Promise.resolve();
  }
}

/** The players made so far, oldest first. */
export const players: FakePlayer[] = [];

mock.module("expo-audio", () => ({
  createAudioPlayer: (source: { uri: string }) => {
    const player = new FakePlayer(source);
    players.push(player);
    return player;
  },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: async () => undefined,
}));
