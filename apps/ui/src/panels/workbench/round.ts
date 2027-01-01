/**
 * One question at a time: every question that waits on the person, from every chat, asked one after another on a screen
 * of its own (the phone's `QuestionRound.tsx`). Here are its rules, without a screen or a server: the order, what an
 * answer, a wait or a change elsewhere does to it, what the end says, and the times a question can be put away until.
 * `roundRun.ts` runs one.
 */
import type {
  FolderPath,
  OpenQuestionsChat,
  ThreadId,
  WaitingQuestion,
  WorkThreadAnswer,
  WorkThreadQuestion,
  WorkThreadQuestionClock,
  WorkThreadQuestionType,
} from "@omp-app/contracts";
import { isPlan, planOption } from "@omp-app/contracts";
import { isOmpQuestion, type OmpQuestionRequest } from "@omp-app/contracts/chat-host";
import type { Draft } from "./keptForms";
import type { ClockOf } from "./questionClocks";
import { QUESTION_TYPES, type QuestionCounts, typeName } from "./questionTypes";

/** A question asked in a thread: it is answered here, or put away until later. */
export interface ThreadItem {
  readonly kind: "thread";
  readonly key: string;
  readonly chat: ThreadId | null;
  readonly asked: WaitingQuestion;
  /** What it needs of the person; null on a server that does not sort them. */
  readonly type: WorkThreadQuestionType | null;
  /** When it goes ahead by itself; null: it waits for the person. */
  readonly clock: WorkThreadQuestionClock | null;
}
/** omp's own question that stops its chat: its card answers it (`Questions.tsx`), and it cannot be put away. */
export interface OmpItem {
  readonly kind: "omp";
  readonly key: string;
  readonly chat: ThreadId;
  readonly title: string | null;
  readonly folder: FolderPath | null;
  readonly request: OmpQuestionRequest;
}
export type RoundItem = ThreadItem | OmpItem;

export const threadKey = (asked: WaitingQuestion): string =>
  `${asked.thread}:${asked.ask}:${asked.question.id}`;

/** The questions that wait: those to answer, and apart what the person has to do themselves first. */
export interface WaitingItems {
  readonly answer: readonly RoundItem[];
  readonly toDo: readonly ThreadItem[];
}

/**
 * What waits, in a round's order: what stops a chat first, then the threads' questions by what they need (`typeOf`; to
 * decide before what only the person knows), each kind in the server's order. Those that go ahead by themselves
 * (`clockOf`) come after all that wait for the person.
 */
export function itemsOf(
  chats: readonly OpenQuestionsChat[],
  waiting: readonly WaitingQuestion[],
  typeOf: (asked: WaitingQuestion) => WorkThreadQuestionType | null,
  now: number,
  clockOf: ClockOf = () => null,
): WaitingItems {
  const threads = waiting
    .filter((asked) => !isAway(asked, now))
    .map(
      (asked): ThreadItem => ({
        kind: "thread",
        key: threadKey(asked),
        chat: asked.chat,
        asked,
        type: typeOf(asked),
        clock: clockOf({ thread: asked.thread, ask: asked.ask, question: asked.question.id }),
      }),
    );
  const waits = threads.filter(({ clock }) => clock === null);
  return {
    answer: [
      ...chats.flatMap((chat) =>
        chat.requests.filter(isOmpQuestion).map(
          (request): OmpItem => ({
            kind: "omp",
            key: `omp:${chat.threadId}:${request.id}`,
            chat: chat.threadId,
            title: chat.title,
            folder: chat.folder,
            request,
          }),
        ),
      ),
      ...waits.filter(({ type }) => type !== "do" && type !== "tell"),
      ...waits.filter(({ type }) => type === "tell"),
      ...threads.filter(({ clock, type }) => clock !== null && type !== "do"),
    ],
    toDo: threads.filter(({ type }) => type === "do"),
  };
}

/** Put away until a time still to come. */
export const isAway = (asked: WaitingQuestion, now: number): boolean =>
  asked.until !== undefined && asked.until > now;

/** What the person did with a question. */
export type Given =
  | { readonly kind: "answer"; readonly answer: WorkThreadAnswer }
  | { readonly kind: "away"; readonly until: number }
  /** It needs something else of them than its chat said, and is none of this round's. */
  | { readonly kind: "moved"; readonly type: WorkThreadQuestionType };

export type Done =
  /** `before`: what was picked and written by then. */
  | { readonly item: ThreadItem; readonly given: Given; readonly before: Draft | null }
  /** Answered on omp's own card. */
  | { readonly item: OmpItem; readonly given: null };
export type DoneThread = Extract<Done, { readonly item: ThreadItem }>;

export interface Round {
  readonly startedAt: number;
  /** When the last question was done; null while there is one. */
  readonly endedAt: number | null;
  /** The questions still to do, the one on the screen first. */
  readonly left: readonly RoundItem[];
  readonly done: readonly Done[];
  /** The newest of `done` while it can be taken back: it is not sent yet. */
  readonly held: DoneThread | null;
  /** What is picked and written, by the question's key. */
  readonly drafts: Readonly<Record<string, Draft>>;
  /** Why the answer to a question that came back did not go. */
  readonly refused: { readonly key: string; readonly reason: string } | null;
  /** Questions that no longer wait while something was written to them: each stays until the person is done with it. */
  readonly over: readonly string[];
  /** What is said for a moment of a question that went by itself; see `lineOf`. */
  readonly told: string | null;
  /** Whether the question on the screen came from behind (the next one) or is one that came back. */
  readonly way: "on" | "back";
}

export const EMPTY_DRAFT: Draft = {
  picked: [],
  typed: undefined,
  note: undefined,
  skipped: false,
};

export const beginRound = (items: readonly RoundItem[], now: number): Round => ({
  startedAt: now,
  endedAt: items.length === 0 ? now : null,
  left: items,
  done: [],
  held: null,
  drafts: {},
  refused: null,
  over: [],
  told: null,
  way: "on",
});

/** Where the round is: the question on the screen, of how many, and how many are done. */
export function placeIn(round: Round): {
  readonly at: number;
  readonly of: number;
  readonly done: number;
} {
  const done = round.done.length;
  const of = done + round.left.length;
  return { at: Math.min(done + 1, of), of, done };
}

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> => {
  const { [key]: _, ...rest } = record;
  return rest;
};

/** The round after `done`, which is no longer among those left. */
function after(round: Round, done: Done, now: number): Round {
  const left = round.left.filter(({ key }) => key !== done.item.key);
  return {
    ...round,
    left,
    done: [...round.done, done],
    drafts: without(round.drafts, done.item.key),
    refused: null,
    over: round.over.filter((key) => key !== done.item.key),
    told: null,
    way: "on",
    endedAt: left.length === 0 ? now : null,
  };
}

/** The question on the screen has its answer, or is put away; it can be taken back until it is sent (`sent`). */
export function give(round: Round, given: Given, now: number): Round {
  const item = round.left[0];
  if (item?.kind !== "thread") return round;
  const done = { item, given, before: round.drafts[item.key] ?? null };
  return { ...after(round, done, now), held: done };
}

/** omp has the answer its own card gave. */
export function ompAnswered(round: Round, key: string, now: number): Round {
  const item = round.left.find((each) => each.key === key);
  return item?.kind === "omp" ? after(round, { item, given: null }, now) : round;
}

/** The question on the screen goes behind the last one. */
export function toTheEnd(round: Round): Round {
  const [first, ...rest] = round.left;
  if (first === undefined || rest.length === 0) return round;
  return { ...round, left: [...rest, first], refused: null, told: null, way: "on" };
}

/** The held one is on its way to the server: it can no longer be taken back. */
export const sent = (round: Round): Round =>
  round.held === null ? round : { ...round, held: null };

/** What an answer was made of, to go on from. */
const draftOf = ({ picked, typed, note }: WorkThreadAnswer): Draft => ({
  picked,
  typed,
  note,
  skipped: false,
});

/** What was picked and written for a question that was done; null when nothing was. */
export const writtenFor = ({ given, before }: DoneThread): Draft | null =>
  given.kind === "answer" && !given.answer.skipped ? draftOf(given.answer) : before;

/** A question that was done is on the screen again, with what was picked and written. */
function backInFront(round: Round, thread: DoneThread): Round {
  const { item } = thread;
  const draft = writtenFor(thread);
  return {
    ...round,
    endedAt: null,
    left: [item, ...round.left.filter(({ key }) => key !== item.key)],
    done: round.done.filter((each) => each.item.key !== item.key),
    held: round.held?.item.key === item.key ? null : round.held,
    drafts:
      draft === null ? without(round.drafts, item.key) : { ...round.drafts, [item.key]: draft },
    refused: null,
    told: null,
    way: "back",
  };
}

/** The held one is on the screen again, as it was. */
export const takeBack = (round: Round): Round =>
  round.held === null ? round : backInFront(round, round.held);

/** An answer did not go through: its question is on the screen again, as it was, and why. */
export const refuse = (round: Round, done: DoneThread, reason: string): Round => ({
  ...backInFront(round, done),
  refused: { key: done.item.key, reason },
});

/** Said of questions that no longer wait: one that left the screen, and where what was written to one is. */
const ELSEWHERE = "Answered in another place";
export const TO_ITS_THREAD = "No longer asked: your words went to its thread";
export const IN_ITS_BOX = "No longer asked: your words wait in its thread";

/** The line under the bar while nothing can be taken back; null for none. */
export function lineOf(round: Round): string | null {
  const item = round.left[0];
  return item !== undefined && round.over.includes(item.key)
    ? "No longer asked: your words go to its thread"
    : round.told;
}

/** What was picked and written for a question that is no longer asked, as a message in its thread. */
export function asMessage({ question }: WorkThreadQuestion, draft: Draft): string {
  const written = [draft.picked.join(", "), draft.typed ?? "", draft.note ?? ""]
    .map((each) => each.trim())
    .filter((each) => each !== "");
  return `${question.replace(/^/gm, "> ")}\n\n${written.join("\n")}`;
}

/** What was written to a question that is no longer asked is in its thread's reply box, and it leaves the round. */
export function boxed(round: Round, key: string, now: number): Round {
  const left = round.left.filter((item) => item.key !== key);
  return {
    ...round,
    left,
    drafts: without(round.drafts, key),
    over: round.over.filter((each) => each !== key),
    told: IN_ITS_BOX,
    // (After the end too, as the page is left there: the end stays the one it was.)
    endedAt: left.length === 0 ? (round.endedAt ?? now) : round.endedAt,
  };
}

/**
 * The round after the questions that wait changed: a new one goes behind the last, one answered, withdrawn or closed
 * elsewhere leaves, unless something is written to it (`over`): it went from under the fingers, words and all, and the
 * keys pressed next were the next question's. `answering`: omp's question whose card is sending its answer; it stays until
 * omp has it. The end stays the end: what is asked while it shows is for the next round.
 */
export function follow(
  round: Round,
  items: readonly RoundItem[],
  answering: ReadonlySet<string>,
  now: number,
): Round {
  if (round.endedAt !== null) return round;
  const known = new Map(items.map((item) => [item.key, item]));
  const written = (item: RoundItem): boolean => {
    const draft = round.drafts[item.key];
    return (
      item.kind === "thread" && draft !== undefined && worthKeeping(draft, item.asked.question)
    );
  };
  const kept = round.left.flatMap(
    (item) => known.get(item.key) ?? (answering.has(item.key) || written(item) ? [item] : []),
  );
  const over = kept.map(({ key }) => key).filter((key) => !known.has(key) && !answering.has(key));
  const mine = new Set(
    [...round.left, ...round.done.map(({ item }) => item)].map(({ key }) => key),
  );
  const left = [...kept, ...items.filter(({ key }) => !mine.has(key))];
  const gone = left[0]?.key !== round.left[0]?.key;
  if (
    left.length === round.left.length &&
    left.every((item, at) => item === round.left[at]) &&
    over.length === round.over.length &&
    over.every((key, at) => key === round.over[at])
  )
    return round;
  return {
    ...round,
    left,
    over,
    endedAt: left.length === 0 ? now : null,
    ...(gone ? { refused: null, told: ELSEWHERE, way: "on" as const } : {}),
  };
}

export const setDraft = (round: Round, key: string, draft: Draft): Round => ({
  ...round,
  drafts: { ...round.drafts, [key]: draft },
});

/** The answer a draft makes, as the server takes it; null while nothing is picked or written. */
export function answerOf(draft: Draft): WorkThreadAnswer | null {
  const typed = draft.typed?.trim() ?? "";
  const note = draft.note?.trim() ?? "";
  if (draft.picked.length === 0 && typed === "") return null;
  return {
    picked: [...draft.picked],
    ...(typed === "" ? {} : { typed }),
    ...(note === "" ? {} : { note }),
    skipped: false,
  };
}

/** Whether a draft holds more than one tap makes again: what is kept when the person leaves the question. */
export const worthKeeping = (draft: Draft, { multi }: WorkThreadQuestion): boolean =>
  (draft.typed ?? "").trim() !== "" ||
  (draft.note ?? "").trim() !== "" ||
  (multi && draft.picked.length > 0);

const count = (number: number, one: string): string => `${number} ${one}${number === 1 ? "" : "s"}`;
const chatsOf = (items: readonly RoundItem[]): string =>
  `from ${count(new Set(items.map(({ chat }) => chat)).size, "chat")}`;

/** What a round asks: `toDo`, what the person has to do first too, behind the others. */
export const askedNow = (waiting: WaitingItems, toDo: boolean): readonly RoundItem[] =>
  toDo ? [...waiting.answer, ...waiting.toDo] : waiting.answer;
/** The things to do, from the one that was opened on (`key`). */
export function startingAt(items: readonly ThreadItem[], key: string): readonly ThreadItem[] {
  const at = Math.max(
    0,
    items.findIndex((item) => item.key === key),
  );
  return [...items.slice(at), ...items.slice(0, at)];
}
export const thingsToDo = (many: number): string => `${count(many, "thing")} to do yourself`;

/** What the button that opens a round says. */
export interface Offer {
  readonly title: string;
  /** What they are, and from how many chats; empty when there is nothing to say of them. */
  readonly from: string;
}
/** "2 to decide, 1 to tell". */
const kindWords = (counts: QuestionCounts): readonly string[] =>
  QUESTION_TYPES.flatMap(({ type }) => (counts[type] === 0 ? [] : [`${counts[type]} to ${type}`]));

/** The button that opens a round of `items`. */
export function offerWords(items: readonly RoundItem[]): Offer {
  const sorted = items.some((item) => item.kind === "thread" && item.type !== null);
  const counts = { decide: 0, tell: 0, do: 0 };
  // omp's own question is one to decide: it stops its chat for it.
  for (const item of items) counts[item.kind === "omp" ? "decide" : (item.type ?? "decide")] += 1;
  return {
    title: `Answer ${count(items.length, "question")}`,
    from: [...(sorted ? kindWords(counts) : []), chatsOf(items)].join(", "),
  };
}

/** The button that opens a round of one chat's questions; null with none. `sorted`: the server says what they need. */
export function chatOffer(counts: QuestionCounts, sorted: boolean): Offer | null {
  const many = counts.decide + counts.tell + counts.do;
  if (many === 0) return null;
  return {
    title: `Answer ${count(many, "question")}`,
    from: sorted ? kindWords(counts).join(", ") : "",
  };
}

/** What the end says. `cheer`: at least one was answered; `paper`: and no plan was refused; `oneChat`: the round was one chat's, which goes without saying. */
export function endWords(
  round: Round,
  oneChat = false,
): {
  readonly cheer: boolean;
  readonly paper: boolean;
  readonly title: string;
  readonly line: string | null;
  readonly away: string | null;
} {
  const ended = round.endedAt ?? round.startedAt;
  const answered = round.done.filter(({ given }) => given === null || given.kind === "answer");
  const untils = round.done.flatMap(({ given }) => (given?.kind === "away" ? [given.until] : []));
  const minutes = Math.round((ended - round.startedAt) / 60_000);
  const took =
    ended - round.startedAt < 60_000 ? "in under a minute" : `in ${count(minutes, "minute")}`;
  const cheer = answered.length > 0;
  const refused = round.done.some(
    ({ item, given }) =>
      given?.kind === "answer" &&
      item.kind !== "omp" &&
      isPlan(item.asked.question.options) &&
      given.answer.picked.some((label) => planOption(label)?.stands === "no"),
  );
  const from = oneChat ? "" : ` ${chatsOf(answered.map(({ item }) => item))}`;
  return {
    cheer,
    paper: cheer && !refused,
    title: cheer ? "All done" : "Nothing left for now",
    line: cheer ? `${count(answered.length, "question")}${from}, ${took}` : null,
    away: awayWords(untils, ended),
  };
}

function awayWords(untils: readonly number[], now: number): string | null {
  const first = Math.min(...untils);
  if (untils.length === 0) return null;
  const when = dayAndTime(first, now);
  const together = untils.every((until) => dayAndTime(until, now) === when);
  return `${untils.length} ${untils.length === 1 ? "comes" : "come"} back${together ? "" : ", the first"} ${when}`;
}

/** The line that offers to take the held one back. */
export function heldWords({ given }: DoneThread, now: number): string {
  if (given.kind === "away") return `Back ${dayAndTime(given.until, now)}`;
  if (given.kind === "moved") return `Moved to ${typeName(given.type)}`;
  const { picked, typed, skipped } = given.answer;
  return skipped ? "Skipped" : [...picked, ...(typed === undefined ? [] : [typed])].join(", ");
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

const clock = (at: Date): string =>
  `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
/** How many days after `now`'s day `at`'s is, as the calendar has them. */
const daysAfter = (at: Date, now: Date): number =>
  Math.round(
    (new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000,
  );
const dayName = (at: Date): string => WEEKDAYS[at.getDay()] as string;
const date = (at: Date): string => `${at.getDate()} ${MONTHS[at.getMonth()]}`;

/** "tonight at 20:00", "tomorrow at 09:00", "on Sunday at 09:00", "on 3 Jan at 09:00". */
function dayAndTime(until: number, from: number): string {
  const at = new Date(until);
  const days = daysAfter(at, new Date(from));
  const day =
    days === 0
      ? at.getHours() >= 18
        ? "tonight"
        : "today"
      : days === 1
        ? "tomorrow"
        : `on ${days < 7 ? dayName(at) : date(at)}`;
  return `${day} at ${clock(at)}`;
}

/** A time a question can be put away until. */
export interface Reminder {
  readonly label: string;
  /** Its day and clock time. */
  readonly when: string;
  readonly until: number;
}

/** `now`'s day and `days` more, at `hours`:00, or at `now`'s own time. */
function onDay(now: Date, days: number, hours?: number): Date {
  const at = new Date(now);
  at.setDate(at.getDate() + days);
  if (hours !== undefined) at.setHours(hours, 0, 0, 0);
  return at;
}

/** From this hour on, tonight is nearly over: a few hours from now is offered in its place. */
const EVENING = 19;
const MORNING = 9;

export function reminders(from: number): readonly Reminder[] {
  const now = new Date(from);
  const reminder = (label: string, at: Date): Reminder => {
    const days = daysAfter(at, now);
    const day =
      days === 0 ? "Today" : days === 1 ? "Tomorrow" : `${dayName(at).slice(0, 3)} ${date(at)}`;
    return { label, when: `${day} ${clock(at)}`, until: at.getTime() };
  };
  return [
    now.getHours() >= EVENING
      ? reminder("In 3 hours", new Date(from + 3 * 3_600_000))
      : reminder("Tonight", onDay(now, 0, 20)),
    reminder("In a day", onDay(now, 1)),
    reminder("Tomorrow morning", onDay(now, 1, MORNING)),
    reminder("In 3 days", onDay(now, 3)),
    reminder("In a week", onDay(now, 7)),
  ];
}

/** The next 14 days, each until 09:00: `label` its weekday, `when` its date. */
export function reminderDays(from: number): readonly Reminder[] {
  const now = new Date(from);
  return Array.from({ length: 14 }, (_, index) => {
    const at = onDay(now, index + 1, MORNING);
    return { label: dayName(at).slice(0, 3), when: date(at), until: at.getTime() };
  });
}
