import { STYLES } from "../theme/style";
import type { Answers } from "./plan";

/** One choice of a question: the value it gives its answer, its words, and a line more. */
export interface SetupOption {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
}

/** One card of the setup: which answer it fills, its words and its choices. Every card can be skipped. */
export interface SetupQuestion {
  readonly id: keyof Answers;
  readonly title: string;
  readonly detail?: string;
  /** Several may be picked. */
  readonly multi?: boolean;
  readonly options: readonly SetupOption[];
}

/** The questions, in the order asked: what omp is for first, as it picks the starting point for the rest. */
export const QUESTIONS: readonly SetupQuestion[] = [
  {
    id: "uses",
    title: "What will you mostly use it for?",
    detail:
      "Select all that apply. Your answer sets a starting point that the next questions adjust.",
    multi: true,
    options: [
      {
        value: "coding",
        label: "Coding in a project",
        detail: "The agent thinks longer and asks before changing files",
      },
      {
        value: "writing",
        label: "Research and writing",
        detail: "Balanced thinking, asks before changing files",
      },
      {
        value: "study",
        label: "Study and notes",
        detail: "Asks before every action, so you see each step",
      },
      {
        value: "parallel",
        label: "Running many agents at once",
        detail: "Suggests splitting work and waits for usage limits",
      },
      { value: "trying", label: "Just trying it out", detail: "The defaults" },
    ],
  },
  {
    id: "devices",
    title: "Where will you use it?",
    detail: "Select all that apply.",
    multi: true,
    options: [
      { value: "computer", label: "This computer" },
      { value: "phone", label: "A phone" },
      { value: "tablet", label: "A tablet" },
      { value: "other-computer", label: "Another computer" },
    ],
  },
  {
    id: "away",
    title: "While a chat works, do you…",
    options: [
      { value: "false", label: "Watch it work" },
      {
        value: "true",
        label: "Leave it and come back",
        detail: "Notifications tell you when it needs you",
      },
    ],
  },
  {
    id: "notify",
    title: "Notify you when a chat needs you or a reply ends?",
    detail: "On this device. The setup turns them on and sends a test.",
    options: [
      { value: "true", label: "Yes, on this device" },
      { value: "false", label: "Not now" },
    ],
  },
  {
    id: "themeMode",
    title: "Light or dark?",
    options: [
      { value: "system", label: "Match the system" },
      { value: "light", label: "Light" },
      { value: "dark", label: "Dark" },
    ],
  },
  {
    id: "style",
    title: "Which style should the app have?",
    detail: "Every style works with light and dark. You can change it later in Settings → App.",
    options: STYLES.map((style) => ({ value: style.id, label: style.name, detail: style.words })),
  },
  {
    id: "groupTools",
    title: "When a chat makes several tool calls in a row…",
    options: [
      { value: "true", label: "Show them as one line", detail: "Select the line to see each call" },
      { value: "false", label: "Show every call" },
    ],
  },
  {
    id: "approval",
    title: "Before a chat changes files or runs commands, should it ask you?",
    options: [
      { value: "always-ask", label: "Ask before every action" },
      { value: "write", label: "Ask before changing files" },
      { value: "yolo", label: "Never ask", detail: "The default" },
    ],
  },
  {
    id: "waitForReset",
    title: "When your model's usage limit is reached…",
    options: [
      { value: "true", label: "Wait for the reset, then continue" },
      { value: "false", label: "Stop and notify me", detail: "The default" },
    ],
  },
];

/** The answer a card's picks give: lists for several, true/false, or the value as it is. */
export function answerOf(
  question: SetupQuestion,
  picked: readonly string[],
): Answers[keyof Answers] {
  if (question.multi) return picked as never;
  const [one] = picked;
  if (one === undefined) return undefined;
  if (one === "true" || one === "false") return one === "true";
  return one as never;
}
