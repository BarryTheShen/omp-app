/**
 * Keeps the app going, and its link with it, for a while after its person leaves it. (A few minutes away were enough to
 * lose it, Dec 22.) iOS freezes an app a few seconds after it left the screen; its link dies with it, and each return
 * waited 2 to 14 s for a new one. An app that plays audio is let go on, so this one plays silence, beside whatever else
 * the phone plays, until the minutes chosen in Settings → App have passed or the app is back in front. What it holds
 * stays current meanwhile, as in front (`useChatList.ts`).
 *
 * The silence comes in stretches played one after another, not in a loop: whatever goes wrong in here, it ends with its
 * stretch and iOS freezes the app as ever.
 */
import { type AudioPlayer, createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { type StayMinutes, silentWav, stayFrom, stillStays } from "./stayMinutes";

/** One stretch of silence: 480 KB, written once into the cache. */
const STRETCH_SECONDS = 60;
/** Silence that was paused (headphones taken off, a call) goes on after this long, then after twice as long, and so on. */
const PLAY_ON_MS = 1_000;
const LONGEST_PLAY_ON_MS = 30_000;
/** How often an app that stays looks at the clock, and how long it may stand still before iOS is taken to have frozen it. */
const LOOK_MS = 2_000;
const FROZEN_MS = 10_000;

const kept = () => new File(Paths.document, "stay-connected.json");

function read(): StayMinutes {
  try {
    const file = kept();
    return stayFrom(file.exists ? JSON.parse(file.textSync()) : undefined);
  } catch {
    return stayFrom(undefined);
  }
}

let minutes = read();
const listeners = new Set<() => void>();

/** Chooses how long, here and for next time. */
export function setStayMinutes(next: StayMinutes): void {
  minutes = next;
  try {
    const file = kept();
    if (!file.exists) file.create();
    file.write(JSON.stringify(next));
  } catch {
    // Not kept: it holds until the app closes.
  }
  for (const listener of listeners) listener();
}

/** The minutes chosen, followed. */
export function useStayMinutes(): StayMinutes {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => minutes,
  );
}

/** The address of a stretch of silence on the phone. */
function silence(): string {
  const file = new File(Paths.cache, `silence-${STRETCH_SECONDS}.wav`);
  // Whole before it is played: iOS gives up on a file with nothing in it (an app ended as it wrote left one), and
  // freezes the app.
  if (file.size === 0) file.writeSync(silentWav(STRETCH_SECONDS));
  return file.uri;
}

/** The stay going on: one leaving of the app, until it is back or the minutes have passed. */
let stay: {
  readonly player: AudioPlayer;
  readonly end: () => void;
  /** The longest this app stood still since it was left. */
  readonly stoodStill: () => number;
} | null = null;
/** Counts the leavings and returns: one that is over by the time iOS is ready to play does not start. */
let turn = 0;

/** The app went behind others: it goes on, playing silence, for the minutes chosen. */
export async function stayOn(): Promise<void> {
  turn += 1;
  const mine = turn;
  if (minutes === 0 || stay !== null) return;
  const leftAt = Date.now();
  await setAudioModeAsync({
    allowsRecording: false,
    playsInSilentMode: true,
    interruptionMode: "mixWithOthers",
    shouldPlayInBackground: true,
  });
  if (mine !== turn) return;
  // The session is kept between two stretches: let go of, it would have to be taken again from behind other apps.
  const player = createAudioPlayer(
    { uri: silence() },
    { updateInterval: 60_000, keepAudioSessionActive: true },
  );
  let again: ReturnType<typeof setTimeout> | undefined;
  let wait = PLAY_ON_MS;
  let lookedAt = leftAt;
  let longest = 0;
  const stoodStill = (): number => {
    const now = Date.now();
    longest = Math.max(longest, now - lookedAt);
    lookedAt = now;
    return longest;
  };
  const clock = setInterval(stoodStill, LOOK_MS);
  const end = (): void => {
    clearInterval(clock);
    clearTimeout(again);
    heard.remove();
    // `remove` alone lets go of the player and leaves it playing until its memory is freed.
    player.pause();
    player.remove();
    stay = null;
  };
  // Told when the playing starts, stops or ends, and each minute.
  const heard = player.addListener("playbackStatusUpdate", (status) => {
    clearTimeout(again);
    if (!stillStays(minutes, leftAt, Date.now())) {
      end();
    } else if (status.didJustFinish) {
      void player.seekTo(0).then(() => {
        if (stay?.player === player) player.play();
      });
    } else if (status.playing) {
      wait = PLAY_ON_MS;
    } else if (status.isLoaded) {
      again = setTimeout(() => player.play(), wait);
      wait = Math.min(2 * wait, LONGEST_PLAY_ON_MS);
    }
  });
  stay = { player, end, stoodStill };
  player.play();
}

/** How long the app stays, in minutes, for the report of a return (`linkWatch.ts`); 9999: always. */
export const stayChosen = (): number => minutes ?? 9_999;

/**
 * The app is back in front: how long it stood still at most since it was left, and whether that is little enough for it
 * to have gone on all the while, so that what it knows of its link is true. By its clock, not by whether the silence
 * plays at this moment: between two stretches, or on a phone with much to do, it does not. Null when it did not stay.
 */
export function backInFront(): { readonly stoodStillMs: number; readonly wentOn: boolean } | null {
  turn += 1;
  if (stay === null) return null;
  const stoodStillMs = stay.stoodStill();
  stay.end();
  return { stoodStillMs, wentOn: stoodStillMs < FROZEN_MS };
}
