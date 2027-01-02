/**
 * The iPhone app's own tours: a part of the screen lit up, a few words, Next. The web app's tours point at its page
 * (`apps/ui/src/tour/tours.ts`), so the phone has these instead. A step's `target` names a `TourTarget`; with none (or
 * when that part is not on screen) its words show in the middle. `before` names an action to run first (`useTourAction`).
 */
import { brand } from "@omp-app/contracts/brand";
import { OMP } from "../../../ui/src/ompName";
import { DEVICE_NAME } from "../deviceName";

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
      title: `${brand.name} on your ${DEVICE_NAME}`,
      text: "Your chats run on your own server and continue while the app is closed. This app shows the same chats as your other devices, in real time.",
    },
    {
      target: "chats",
      title: "Your chats",
      text: "Tap this button, or swipe right anywhere on the chat, to show your chats. They are grouped as pinned and recent, and chats that are waiting for you come first in each group.",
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
      text: "Write your messages here. While the chat works, your messages steer the reply. ＋ opens a panel with the camera, your newest photos, Files, secrets and this chat's settings. Tap a photo to attach it. With voice input turned on, the microphone at the end of an empty message box starts a recording.",
    },
    {
      target: "model",
      title: "Model and thinking",
      text: "The chat's model and its thinking level. Tap them to change either, or to use a role.",
    },
    {
      target: "details",
      title: "The details panel",
      text: "Tap this button, or swipe left anywhere on the chat. The bar at the bottom opens Progress, Workbench, Subagents, Files, Jobs, Usage and more.",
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
      text: "Each chat keeps its work here, with one thread for each bug, feature, task or question. A thread has steps, links and questions. Work continues while you are away, and everything that needs your attention is collected here.",
    },
    {
      target: "workbench-list",
      title: "The threads",
      text: "Tap a thread to read it. Swipe it left to pin or close it, or touch and hold it for more actions.",
    },
    {
      target: null,
      title: "Questions for you",
      text: "A thread with a question for you is marked Waiting for you. Your answers stay in the thread until you send them, so you can answer one at a time.",
    },
  ],
};

export const AGENTS_TOUR: PhoneTour = {
  id: "phone-agents",
  title: "Persistent agents on the phone",
  steps: [
    {
      target: "agents",
      before: "open-chats",
      title: "Persistent agents",
      text: "A persistent agent is a chat for long-term work, such as a project, your applications or the machines at home. It is always listed here, regardless of its folder.",
    },
    {
      target: null,
      title: "Create one",
      text: "In a new chat, select Persistent agent above the message box. For an existing chat, touch and hold it in the list and select Move to Agents. Move to Chats reverses this.",
    },
    {
      target: null,
      title: "Differences from a chat",
      text: "After almost an hour without activity, a long conversation is summarized, and its last messages are kept unchanged. This lowers the cost of your next message. Updates from other chats are delivered with that message.",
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
      title: "Send one message to everyone",
      text: "The megaphone sends one message to all agents, all chats or both. The message starts no agents. Running chats read it at their next step, and the others at their next turn. You can see who has read the message, and you can withdraw it.",
    },
  ],
};

export const WAKE_UPS_TOUR: PhoneTour = {
  id: "phone-wake-ups",
  title: "Wake-ups",
  steps: [
    {
      target: null,
      title: "Set a time",
      text: "Tell a chat when to start working, for example “every day at 9:00, look for new papers”. The chat sets that time and then starts automatically, even when no app is open.",
    },
    {
      target: null,
      title: "View and edit wake-ups",
      text: "Touch and hold a chat in the list and select Wake-ups… to see its times. Each has a switch, and a button adds a new one. Settings → App → Wake-ups lists the wake-ups of all chats.",
    },
  ],
};

export const HELPERS_TOUR: PhoneTour = {
  id: "phone-helpers",
  title: "A chat's subagents",
  steps: [
    {
      target: null,
      before: "open-chats",
      title: "Subagents are listed below their chat",
      text: "A chat shows how many subagents worked for it in the last day, for example “3 subagents, 2 working”. Use the arrow at the end of the row to show each subagent with its action and running time.",
    },
    {
      target: null,
      title: "Open a subagent like a chat",
      text: "Tap a subagent to see its instructions and its current work, with Stop while it is working. The message box at the bottom sends only to this subagent and resumes a finished one. The chat's name at the top opens the chat.",
    },
  ],
};

export const REQUESTS_TOUR: PhoneTour = {
  id: "phone-feature-requests",
  title: "Request a missing feature",
  steps: [
    {
      target: null,
      title: "Ask any chat",
      text: "The chat checks the app's guide. If the feature is missing, the chat sends your request in a thread to the agent that builds the app.",
    },
    {
      target: null,
      title: "Nothing is built without your approval",
      text: "The plan appears in the thread as a question with Build it, Change it and Don't build it. No work starts until you approve, and the bar at the top shows the status of the plan. When the feature is available, the chat you asked continues with your request.",
    },
    {
      target: "agents",
      before: "open-chats",
      title: "The agent that receives the requests",
      text: "Touch and hold a persistent agent here and select Receives feature requests. Only one agent can receive them. Without one, a chat only tells you that the app does not have the feature.",
    },
  ],
};

export const CHATS_ON_PI_TOUR: PhoneTour = {
  id: "phone-chats-on-pi",
  title: "Chats on pi",
  steps: [
    {
      target: "runs-on",
      title: "What a new chat runs on",
      text: `Runs on is above the message box of a new chat. Select ${OMP}, which runs all your chats so far, or pi, a second agent program that comes with the app. Your text stays in the box. A chat keeps the program that it started with.`,
    },
    {
      target: null,
      title: "Sign in once",
      text: `pi has its own sign-ins, separate from those of ${OMP}. They are in Settings → Providers → Sign-in for pi. A chat that needs a sign-in tells you, and its Sign in button opens this page.`,
    },
    {
      target: null,
      title: "What it has",
      text: `A chat on pi has your instructions, skills, memory, secrets and MCP servers, and also Workbench, jobs and subagents, like a chat on ${OMP}. It has no plan mode, goals or roles.`,
    },
  ],
};

export const PHONE_TOURS: readonly PhoneTour[] = [
  BASICS_TOUR,
  WORKBENCH_TOUR,
  AGENTS_TOUR,
  TO_ALL_TOUR,
  WAKE_UPS_TOUR,
  HELPERS_TOUR,
  REQUESTS_TOUR,
  CHATS_ON_PI_TOUR,
];

/** The phone tours that show what an update of What's new brought (by the update's id). */
export const UPDATE_TOURS: Readonly<Record<string, readonly string[]>> = {
  "2026-12-30-persistent-agents": [AGENTS_TOUR.id],
  "2026-12-30-message-to-all": [TO_ALL_TOUR.id],
  "2026-12-31-wake-ups": [WAKE_UPS_TOUR.id],
  "2027-01-02-helpers-in-the-list": [HELPERS_TOUR.id],
  "2027-01-02-feature-requests": [REQUESTS_TOUR.id],
  "2027-01-10-chats-on-pi": [CHATS_ON_PI_TOUR.id],
};

export function phoneTour(id: string): PhoneTour | undefined {
  return PHONE_TOURS.find((tour) => tour.id === id);
}
