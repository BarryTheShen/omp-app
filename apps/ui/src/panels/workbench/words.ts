/**
 * Workbench's words and readings that need no page: the kinds and states as a person reads them, who wrote what, the
 * tags in use, and an ask's answers. The web panel and the phone app share them.
 */
import type {
  ThreadId,
  WorkThreadAnswer,
  WorkThreadAuthor,
  WorkThreadEntry,
  WorkThreadId,
  WorkThreadKind,
  WorkThreadQuestion,
  WorkThreadSortedKind,
  WorkThreadState,
  WorkThreadSummary,
} from "@omp-app/contracts";
import type { QuestionRecord } from "@omp-app/contracts/chat-host";
import type { TimelineRow } from "./rows";

/** The kinds a person picks from; New (not sorted yet) first: the chat that takes the thread gives it its kind. */
export const KINDS: readonly { readonly kind: WorkThreadKind; readonly label: string }[] = [
  { kind: "new", label: "New" },
  { kind: "bug", label: "Bug" },
  { kind: "feature", label: "Feature" },
  { kind: "task", label: "Task" },
  { kind: "question", label: "Question" },
];

export const STATE_LABELS: Record<WorkThreadState, string> = { open: "Open", closed: "Closed" };

export const kindLabel = (kind: WorkThreadKind): string =>
  kind === "briefing" ? "Briefing" : (KINDS.find((one) => one.kind === kind)?.label ?? kind);

/** The kinds a thread can be given once opened (not New again). */
export const SORTED_KINDS: readonly WorkThreadSortedKind[] = ["bug", "feature", "task", "question"];

/** A thread's title by its id in the list, or null (none, or not in it). */
export const titleOf = (
  threads: readonly WorkThreadSummary[],
  id: WorkThreadId | null | undefined,
): string | null => (id == null ? null : (threads.find((one) => one.id === id)?.title ?? null));

/** Who wrote something, as the person reads it. */
export function authorName(author: WorkThreadAuthor, here: ThreadId | null): string {
  if (author.kind === "person") return "You";
  if (author.kind === "app") return "The app";
  // The thread's own chat is "This chat", not its name (a chat named "hello" read as a person); another chat by name. In
  // a shared thread `here` is the chat whose Workbench shows it: each of its chats is one of two.
  if (author.threadId === here) return "This chat";
  return author.title ?? "A chat";
}

/** Every tag the threads carry, the most used first, then by name. */
export function tagsInUse(threads: readonly WorkThreadSummary[]): string[] {
  const counts = new Map<string, number>();
  for (const thread of threads)
    for (const tag of thread.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([tag]) => tag);
}

/** The question records a question card draws, made from a thread's ask. */
export const recordOf = (
  ask: string,
  question: WorkThreadQuestion,
  askedAt: number,
): QuestionRecord => ({
  id: `${ask}:${question.id}`,
  toolCallId: ask,
  questionId: question.id,
  question: question.question,
  ...(question.header === undefined ? {} : { header: question.header }),
  ...(question.context === undefined ? {} : { context: question.context }),
  options: question.options,
  multi: question.multi,
  ...(question.recommended === undefined ? {} : { recommended: question.recommended }),
  askedAt,
  answer: null,
});

/** Each ask's latest answers and the questions already sent, read from the timeline. */
export function asksIn(
  entries: readonly WorkThreadEntry[],
): Map<string, { answers: Map<string, WorkThreadAnswer>; sent: Set<string> }> {
  const asks = new Map<string, { answers: Map<string, WorkThreadAnswer>; sent: Set<string> }>();
  for (const entry of entries) {
    if (entry.type === "question") asks.set(entry.id, { answers: new Map(), sent: new Set() });
    else if (entry.type === "answer")
      asks.get(entry.ask)?.answers.set(entry.questionId, entry.answer);
    else if (entry.type === "sent")
      for (const id of entry.questionIds) asks.get(entry.ask)?.sent.add(id);
  }
  return asks;
}

/** The entries that hold words to read, not one line about what changed. */
const WORDS = new Set<TimelineRow["type"]>(["created", "update", "message", "question"]);

type Sent = ReadonlyMap<string, { readonly sent: ReadonlySet<string> }>;

/**
 * What a thread still asks the person: the asks with a question not answered yet, in reading order, and how many. A
 * closed one asks nothing more, though a question in it has no answer.
 */
export function waitingIn(
  shown: readonly TimelineRow[],
  asks: Sent,
  state: WorkThreadSummary["state"] | undefined,
): { readonly asks: readonly WorkThreadEntry["id"][]; readonly questions: number } {
  const waiting: WorkThreadEntry["id"][] = [];
  let questions = 0;
  for (const entry of state === "closed" ? [] : shown) {
    if (entry.type !== "question") continue;
    const open = entry.questions.filter(({ id }) => asks.get(entry.id)?.sent.has(id) !== true);
    questions += open.length;
    if (open.length > 0) waiting.push(entry.id);
  }
  return { asks: waiting, questions };
}

export const questionsWait = (count: number): string =>
  count === 1 ? "1 question waits for you" : `${count} questions wait for you`;

/**
 * Where a thread opens, of its entries in reading order: while it waits on the person, at the first words they have not
 * read (`seenAt`: when they last looked), so they read before they answer, else at what it asks, unless they wrote since.
 * Null: at its end.
 */
export function opensAt(
  shown: readonly TimelineRow[],
  asks: Sent,
  seenAt: number,
  state: WorkThreadSummary["state"] | undefined,
): TimelineRow | null {
  const [waits] = waitingIn(shown, asks, state).asks;
  if (waits === undefined) return null;
  const at = shown.findIndex((entry) => entry.id === waits);
  const wrote = shown.findLastIndex((entry) => entry.type === "message");
  return firstUnread(shown, seenAt) ?? (wrote > at ? null : (shown[at] ?? null));
}

const firstUnread = (shown: readonly TimelineRow[], seenAt: number) =>
  shown.find((entry) => entry.at > seenAt && entry.by.kind !== "person" && WORDS.has(entry.type));

/** Where a thread was left: the first entry in view, and how far under the view's top it began (above it: less than 0). */
export interface ReadingPlace {
  readonly entry: WorkThreadEntry["id"];
  readonly under: number;
}

/** Whether a thread opens where it was left: the entry is still there, and there are no new words to read instead. */
export const opensWhereLeft = (
  shown: readonly TimelineRow[],
  seenAt: number,
  place: ReadingPlace | undefined,
): place is ReadingPlace =>
  place !== undefined &&
  shown.some((entry) => entry.id === place.entry) &&
  firstUnread(shown, seenAt) === undefined;
