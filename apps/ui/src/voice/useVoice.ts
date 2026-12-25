import type { AppClient } from "@omp-app/client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cutOffByReload } from "../cutOff";
import { canCapture } from "./capture";
import { placeKey, type VoicePlace } from "./place";
import { VoiceSession, type VoiceSnapshot } from "./session";
import { useVoiceSettings } from "./settings";

/** One voice session for each connection, shared by every message box of the page: one recording at a time. */
const sessions = new WeakMap<AppClient, VoiceSession>();

export function voiceSession(client: AppClient): VoiceSession {
  const known = sessions.get(client);
  if (known !== undefined) return known;
  const session = new VoiceSession(client);
  sessions.set(client, session);
  cutOffByReload(() => session.getSnapshot().phase !== "idle");
  return session;
}

export function useVoice(client: AppClient): { session: VoiceSession; snapshot: VoiceSnapshot } {
  const session = voiceSession(client);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  return { session, snapshot };
}

/** Whether the mic button shows: voice input on, a server named, and a browser that can capture. */
export function useVoiceAvailable(client: AppClient): boolean {
  const settings = useVoiceSettings(client);
  return (
    settings?.settings.enabled === true && settings.settings.servers.length > 0 && canCapture()
  );
}

/**
 * Voice input for one text box (the chat's message box, Workbench's boxes), named by its `place`: whether its mic shows,
 * whether this box holds the page's one recording, and `start`, which records for this box; while another box has the
 * recording it says where instead (`elsewhere`, `RecordingElsewhere`).
 */
export function useVoiceInput(
  client: AppClient,
  place: VoicePlace,
): {
  readonly available: boolean;
  readonly session: VoiceSession;
  readonly snapshot: VoiceSnapshot;
  readonly recordingHere: boolean;
  readonly elsewhere: boolean;
  readonly closeElsewhere: () => void;
  readonly start: () => void;
} {
  const key = placeKey(place);
  const available = useVoiceAvailable(client);
  const { session, snapshot } = useVoice(client);
  const recording = snapshot.phase !== "idle" && snapshot.place !== null;
  const recordingHere = recording && snapshot.place !== null && placeKey(snapshot.place) === key;
  /** The mic was pressed while another box has the recording. */
  const [asked, setAsked] = useState(false);
  const now = useRef(place);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the place
  useEffect(() => {
    const before = now.current;
    now.current = place;
    if (placeKey(before) !== key) session.renamed(before, place);
    return session.boxAt(place);
  }, [session, key]);
  const start = (): void => {
    // One whose microphone could not start holds nothing.
    const taken = recording && snapshot.phase !== "error";
    setAsked(taken && !recordingHere);
    if (!taken) void session.start(place);
  };
  return {
    available,
    session,
    snapshot,
    recordingHere,
    elsewhere: asked && recording && !recordingHere,
    closeElsewhere: () => setAsked(false),
    start,
  };
}

/** A recording's words after what the box holds, with one space between. */
export const withSpoken = (before: string, spoken: string): string => {
  const words = spoken.trim();
  if (words === "") return before;
  return before === "" || /\s$/.test(before) ? before + words : `${before} ${words}`;
};
