import type { AppClient } from "@omp-app/client";
import { useId, useSyncExternalStore } from "react";
import { canCapture } from "./capture";
import { VoiceSession, type VoiceSnapshot } from "./session";
import { useVoiceSettings } from "./settings";

/** One voice session for each connection, shared by every message box of the page: one recording at a time. */
const sessions = new WeakMap<AppClient, VoiceSession>();

export function voiceSession(client: AppClient): VoiceSession {
  let session = sessions.get(client);
  if (session === undefined) {
    session = new VoiceSession(client);
    sessions.set(client, session);
  }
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
 * Voice input for one text box (the chat's message box, Workbench's boxes): whether its mic shows, whether this box or
 * another holds the page's one recording, and `start`, which records for this box unless another records already.
 */
export function useVoiceInput(client: AppClient): {
  readonly available: boolean;
  readonly session: VoiceSession;
  readonly snapshot: VoiceSnapshot;
  readonly recordingHere: boolean;
  readonly recordingElsewhere: boolean;
  readonly start: () => void;
} {
  const owner = useId();
  const available = useVoiceAvailable(client);
  const { session, snapshot } = useVoice(client);
  const recordingHere = snapshot.phase !== "idle" && snapshot.owner === owner;
  const recordingElsewhere = snapshot.phase !== "idle" && !recordingHere;
  const start = (): void => {
    if (!recordingElsewhere) void session.start(owner);
  };
  return { available, session, snapshot, recordingHere, recordingElsewhere, start };
}

/** A recording's words after what the box holds, with one space between. */
export const withSpoken = (before: string, spoken: string): string => {
  const words = spoken.trim();
  if (words === "") return before;
  return before === "" || /\s$/.test(before) ? before + words : `${before} ${words}`;
};
