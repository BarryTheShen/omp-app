/**
 * What the pills above the message box say in the room they have (`ChatPills`). How many questions wait for the person,
 * until when the chat is paused, the tasks done and how many subagents there are always stand whole and on one line; words
 * give way to them, one after another: "subagents", "questions" and "Paused" (their signs say it), how many messages wait
 * (they stand under the row) and the task in hand, which is cut short before that. Where even so there is too little room,
 * in a very narrow pane, the row takes a second line.
 *
 * It was the to-do list's pill that gave all the room, and its count broke over two lines (the owner, Dec 27, 2026).
 */

/** What there is to say. */
export interface PillsSaid {
  /** "5 questions", and "5" for the same. */
  readonly asks: { readonly whole: string; readonly count: string } | null;
  /** "until 10:11 PM" or "12:34", and "· 3 wait". */
  readonly pause: { readonly clock: string; readonly waits: string | null } | null;
  /** "0/24", and the task in hand. */
  readonly todos: { readonly count: string; readonly task: string | null } | null;
  /** "2 of 368 subagents running", and "2 of 368" for the same. */
  readonly agents: { readonly whole: string; readonly count: string } | null;
}

/** Which of the words there is room for. */
export interface PillsForm {
  readonly paused: boolean;
  readonly waits: boolean;
  readonly task: boolean;
  readonly subagents: boolean;
  readonly questions: boolean;
  /** The pills go on in a second line. */
  readonly wraps: boolean;
}

/** How wide the thin letters and the others are in the pills' type, a little more than they are at most. */
const THIN = /[\s:.,·/filt]/;
const [THIN_LETTER, LETTER] = [4, 8];
/** A pill's own room at its sides, and its sign's. */
const SIDES = 20;
const SIGN = 17;
/** Between two pills, and between a pill's parts. */
export const PILL_GAP = 6;
/** Fewer letters of a task say nothing of it. */
const TASK_LETTERS = 8;

type Words = Omit<PillsForm, "wraps">;
const ALL: Words = { paused: true, waits: true, task: true, subagents: true, questions: true };
/** The order in which they give way. */
const LEAVE = ["subagents", "questions", "paused", "waits", "task"] as const;
const FORMS: readonly Words[] = [
  ALL,
  ...LEAVE.map((_, at) => ({
    ...ALL,
    ...Object.fromEntries(LEAVE.slice(0, at + 1).map((word) => [word, false])),
  })),
];

const wordWidth = (said: string): number =>
  [...said].reduce((sum, letter) => sum + (THIN.test(letter) ? THIN_LETTER : LETTER), 0);

/** How wide a pill with these words is, in points; `scale`: how much larger than usual the reader has type. */
export const pillWidth = (words: readonly (string | null)[], scale: number): number =>
  words
    .filter((said) => said !== null)
    .reduce((sum, said) => sum + PILL_GAP + wordWidth(said) * scale, SIDES + SIGN);

/** What the pills say in a row of `room` points. */
export function pillsForm(said: PillsSaid, room: number, scale: number): PillsForm {
  const { asks, pause, todos, agents } = said;
  const width = (form: Words): number => {
    const pills = [
      asks && [form.questions ? asks.whole : asks.count],
      pause && [form.paused ? "Paused" : null, pause.clock, form.waits ? pause.waits : null],
      todos && [todos.count, form.task ? (todos.task?.slice(0, TASK_LETTERS) ?? null) : null],
      agents && [form.subagents ? agents.whole : agents.count],
    ].filter((pill) => pill !== null);
    return pills.reduce((sum, pill) => sum + PILL_GAP + pillWidth(pill, scale), -PILL_GAP);
  };
  const form = FORMS.find((each) => width(each) <= room);
  return { ...(form ?? FORMS.at(-1) ?? ALL), wraps: form === undefined };
}
