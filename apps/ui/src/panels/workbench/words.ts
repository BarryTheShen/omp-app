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
export function authorName(author: WorkThreadAuthor, owner: ThreadId | null): string {
  if (author.kind === "person") return "You";
  if (author.kind === "app") return "The app";
  // The thread's own chat is "This chat", not its name (a chat named "hello" read as a person); another chat by name.
  if (author.threadId === owner) return "This chat";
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

type Ask = WorkThreadEntry & { type: "question" };

/**
 * A thread's entries as they are read: an ask stands where it was answered, under everything posted while it waited, and
 * at the end for as long as it waits. Where it was asked, the text it belongs to often came after it: the owner, Dec 24,
 * "it would make sense that paragraph of text is displayed before the question". Answers and their sending show in their
 * ask's card, not as entries of their own.
 */
export function readingOrder(entries: readonly WorkThreadEntry[]): WorkThreadEntry[] {
  const read: WorkThreadEntry[] = [];
  /** The asks still without their place, each with its questions not answered yet. */
  const waiting = new Map<string, { readonly ask: Ask; readonly open: Set<string> }>();
  for (const entry of entries) {
    if (entry.type === "question")
      waiting.set(entry.id, { ask: entry, open: new Set(entry.questions.map(({ id }) => id)) });
    else if (entry.type === "sent") {
      const answered = waiting.get(entry.ask);
      for (const id of entry.questionIds) answered?.open.delete(id);
      if (answered?.open.size !== 0) continue;
      read.push(answered.ask);
      waiting.delete(entry.ask);
    } else if (entry.type !== "answer") read.push(entry);
  }
  return [...read, ...[...waiting.values()].map(({ ask }) => ask)];
}

/** The entries that hold words to read, not one line about what changed. */
const WORDS = new Set<WorkThreadEntry["type"]>(["created", "update", "message", "question"]);

/**
 * Where a thread opens, of its entries in reading order: while it waits on the person, at the first words they have not
 * read (`seenAt`: when they last looked), so they read before they answer, else at what it asks. Null: at its end.
 */
export function opensAt(
  shown: readonly WorkThreadEntry[],
  asks: ReadonlyMap<string, { readonly sent: ReadonlySet<string> }>,
  seenAt: number,
): WorkThreadEntry | null {
  const waits = shown.find(
    (entry) =>
      entry.type === "question" &&
      entry.questions.some(({ id }) => asks.get(entry.id)?.sent.has(id) !== true),
  );
  if (waits === undefined) return null;
  return firstUnread(shown, seenAt) ?? waits;
}

const firstUnread = (shown: readonly WorkThreadEntry[], seenAt: number) =>
  shown.find((entry) => entry.at > seenAt && entry.by.kind !== "person" && WORDS.has(entry.type));

/** Where a thread was left: the first entry in view, and how far under the view's top it began (above it: less than 0). */
export interface ReadingPlace {
  readonly entry: string;
  readonly under: number;
}

/** Whether a thread opens where it was left: the entry is still there, and there are no new words to read instead. */
export const opensWhereLeft = (
  shown: readonly WorkThreadEntry[],
  seenAt: number,
  place: ReadingPlace | undefined,
): place is ReadingPlace =>
  place !== undefined &&
  shown.some((entry) => entry.id === place.entry) &&
  firstUnread(shown, seenAt) === undefined;
