import type { AgentId, ThreadId, WorkThreadId } from "@omp-app/contracts";
import { createContext } from "react";

/**
 * The text box a recording belongs to, named by what it is a box of: leaving it and coming back finds the recording in
 * it again, in whichever part of the page it shows by then.
 */
export type VoicePlace =
  /** A chat's message box; `threadId` null for a new chat not begun, which its pane names. */
  | { readonly kind: "chat"; readonly threadId: ThreadId | null; readonly pane: string }
  /** The reply box of a Workbench thread. */
  | { readonly kind: "thread"; readonly id: WorkThreadId }
  /** The box at the foot of a chat's Workbench. */
  | { readonly kind: "workbench"; readonly chat: ThreadId }
  /** The box of an agent's page, which gives it a job. */
  | { readonly kind: "agent"; readonly id: AgentId };

export function placeKey(place: VoicePlace): string {
  switch (place.kind) {
    case "chat":
      return `chat:${place.threadId ?? place.pane}`;
    case "thread":
      return `thread:${place.id}`;
    case "workbench":
      return `workbench:${place.chat}`;
    case "agent":
      return `agent:${place.id}`;
  }
}

/** Where it is, in words that go on from "in". */
export const PLACE_WORDS: Readonly<Record<VoicePlace["kind"], string>> = {
  chat: "another chat's message box",
  thread: "a Workbench thread",
  workbench: "Message the Workbench",
  agent: "an agent's page",
};

/** Shows a place's box; null where the page has only one chat (the lite view). */
export const GoToVoiceContext = createContext<((place: VoicePlace) => void) | null>(null);
