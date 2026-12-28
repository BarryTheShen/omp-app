/**
 * The iPhone app's own tours: a part of the screen lit up, a few words, Next. The web app's tours point at its page
 * (`apps/ui/src/tour/tours.ts`), so the phone has these instead. A step's `target` names a `TourTarget`; with none (or
 * when that part is not on screen) its words show in the middle. `before` names an action to run first (`useTourAction`).
 */
import { brand } from "@omp-app/contracts/brand";

export interface PhoneTourStep {
  readonly target: string | null;
  readonly title: string;
  readonly text: string;
  readonly before?: string;
}

export interface PhoneTour {
  readonly id: string;
  readonly title: string;
  readonly steps: readonly PhoneTourStep[];
}

export const BASICS_TOUR: PhoneTour = {
  id: "phone-basics",
  title: "The basics",
  steps: [
    {
      target: null,
      title: `${brand.name} on your iPhone`,
      text: "Your chats run on your own server and keep working while the app is closed. This app shows the same chats as your other devices, live.",
    },
    {
      target: "chats",
      title: "Your chats",
      text: "Tap here, or swipe right anywhere on the chat, for the list of your chats: pinned and recent, in each part the ones that wait for you first.",
    },
    {
      target: "new-chat",
      title: "A new chat",
      text: "Starts a new chat in this folder.",
    },
    {
      target: "chat-menu",
      title: "This chat",
      text: "The chat's name. Tap it for the details panel, this chat's Workbench and its folder's files.",
    },
    {
      target: "message-box",
      title: "The message box",
      text: "Write your message here. While the chat works, what you send steers the reply. ＋ opens a panel under the box: the camera and your newest photos (a tap attaches one), Files, a secret and this chat's settings. With voice input on, the mic at the end of an empty box records.",
    },
    {
      target: "model",
      title: "Model and thinking",
      text: "The chat's model and how hard it thinks. Tap to change either, or pick a role.",
    },
    {
      target: "details",
      title: "The details panel",
      text: "Tap here, or swipe left anywhere on the chat: Progress, Workbench, Subagents, Files, Jobs, Usage and more, at the panel's foot.",
    },
  ],
};

export const WORKBENCH_TOUR: PhoneTour = {
  id: "phone-workbench",
  title: "Workbench on the phone",
  steps: [
    {
      target: null,
      before: "open-workbench",
      title: "Workbench",
      text: "Each chat keeps its work here, one thread per bug, feature, task or question, with its steps, links and questions. Work goes on while you are away; what needs you waits here.",
    },
    {
      target: "workbench-list",
      title: "The threads",
      text: "Tap a thread to read it. Swipe one left to pin or close it; touch and hold it for the rest of its menu.",
    },
    {
      target: null,
      title: "Questions wait for you",
      text: "A thread with a question for you is marked Waiting on you. Your answers wait in the thread until you send them, so you can answer one at a time.",
    },
  ],
};

export const AGENTS_TOUR: PhoneTour = {
  id: "phone-agents",
  title: "Agents on the phone",
  steps: [
    {
      target: "agents",
      before: "open-chats",
      title: "Helpers that stay",
      text: "An agent has a name, a description of what it does and a folder of its own. Under its name stands what it does now, or what wakes it next, and under that the chats of its open jobs. Tap one for its page.",
    },
    {
      target: "new-agent",
      title: "Make one",
      text: "Give it a name and write what it does. On its page you then give it jobs, and choose what wakes it (a time, a GitHub issue, a program, another chat) and what it may use. Each job is a thread in Workbench.",
    },
  ],
};

export const TO_ALL_TOUR: PhoneTour = {
  id: "phone-message-to-all",
  title: "A message to all",
  steps: [
    {
      target: "to-all",
      before: "open-chats",
      title: "Tell everyone at once",
      text: "The megaphone sends one message to all your agents, all your chats or both. It wakes nobody: a chat at work reads it at its next step, the others with their next turn. You see who has read it, and can take it back.",
    },
  ],
};

export const HELPERS_TOUR: PhoneTour = {
  id: "phone-helpers",
  title: "A chat's helpers",
  steps: [
    {
      target: null,
      before: "open-chats",
      title: "Helpers stand under their chat",
      text: "A chat that had helpers (its subagents) at work in the last day says how many: “3 helpers, 2 working”. The arrow at the end of its row shows them, each with what it does and for how long.",
    },
    {
      target: null,
      title: "Open one like a chat",
      text: "Tap one for what it was told and what it does as it does it, with Stop while it works. The box at the bottom goes to that helper alone, and wakes one that has finished. Its chat's name at the top leads to the chat.",
    },
  ],
};

export const PHONE_TOURS: readonly PhoneTour[] = [
  BASICS_TOUR,
  WORKBENCH_TOUR,
  AGENTS_TOUR,
  TO_ALL_TOUR,
  HELPERS_TOUR,
];

/** The phone tours that show what an update of What's new brought (by the update's id). */
export const UPDATE_TOURS: Readonly<Record<string, readonly string[]>> = {
  "2026-12-26-agents": [AGENTS_TOUR.id],
  "2027-01-01-message-to-all": [TO_ALL_TOUR.id],
  "2027-01-02-helpers-in-the-list": [HELPERS_TOUR.id],
};

export function phoneTour(id: string): PhoneTour | undefined {
  return PHONE_TOURS.find((tour) => tour.id === id);
}
