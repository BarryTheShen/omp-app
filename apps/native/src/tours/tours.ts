/**
 * The iPhone app's own tours: a part of the screen lit up, a few words, Next. The web app's tours point at its page
 * (`apps/ui/src/tour/tours.ts`), so the phone has these instead. A step's `target` names a `TourTarget`; with none (or
 * when that part is not on screen) its words show in the middle. `before` names an action to run first (`useTourAction`).
 */
import { brand } from "@omp-app/contracts/brand";
import { OMP } from "../../../ui/src/ompName";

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
  title: "Persistent agents on the phone",
  steps: [
    {
      target: "agents",
      before: "open-chats",
      title: "Persistent agents",
      text: "A chat whose work goes on for weeks (a project, your applications, the machines at home) is a persistent agent. It stands here, whatever its folder, always in the same place.",
    },
    {
      target: null,
      title: "Make one",
      text: "In a new chat, choose Persistent agent above the message box. For a chat you have, touch and hold it in the list and choose Move to Agents; Move to Chats takes it back.",
    },
    {
      target: null,
      title: "What is different",
      text: "Left alone for most of an hour, one with a long conversation is summarised, its last messages kept word for word: your next message is then not paid for with all of it read again. News from other chats waits for that message.",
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

export const WAKE_UPS_TOUR: PhoneTour = {
  id: "phone-wake-ups",
  title: "Wake-ups",
  steps: [
    {
      target: null,
      title: "Say when",
      text: "Tell a chat when it is to get to work by itself: “every day at 9:00, look for new papers”. It sets that time, and from then on starts by itself, also while no app is open.",
    },
    {
      target: null,
      title: "See and change them",
      text: "Touch and hold a chat in the list and choose Wake-ups…: its times, each with a switch, and a button that adds one. Settings → App → Wake-ups lists those of all your chats.",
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
      text: "Touch and hold a persistent agent here and select Takes feature requests. Only one agent can receive them. Without one, a chat only tells you that the app does not have the feature.",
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
      text: `In a new chat, Runs on stands above the message box: ${OMP}, as all your chats so far, or pi, a second agent program that comes with the app. What you have typed stays in the box. A chat stays on the program it began with.`,
    },
    {
      target: null,
      title: "Sign in once",
      text: `pi has sign-ins of its own, apart from ${OMP}'s: Settings → Providers → Sign-in for pi. A chat that needs one says so, and its Sign in leads there.`,
    },
    {
      target: null,
      title: "What it has",
      text: `Your instructions, skills, memory, secrets and MCP servers, Workbench, jobs and subagents, as a chat on ${OMP} has them. It has no plan mode, no goals and no roles.`,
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
