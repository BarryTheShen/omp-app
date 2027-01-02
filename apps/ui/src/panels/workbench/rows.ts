import type {
  WorkThreadAnswer,
  WorkThreadAuthor,
  WorkThreadEntry,
  WorkThreadId,
  WorkThreadLink,
  WorkThreadQuote,
} from "@omp-app/contracts";

/** An entry, or one of the lines that stand for several: each has an id of its own, a time and an author. */
export type TimelineRow = WorkThreadEntry | AnswersRow | LinksRow | EarlierRow;

interface Head {
  readonly id: string;
  readonly at: number;
  readonly by: WorkThreadAuthor;
}
export type Ask = Extract<WorkThreadEntry, { type: "question" }>;

/** Answers to an ask, at the time they went to the chat. */
export interface AnswersRow extends Head {
  readonly type: "answers";
  readonly ask: Ask;
  readonly answers: ReadonlyMap<string, WorkThreadAnswer>;
}

/** What a chat linked in one go. */
export interface LinksRow extends Head {
  readonly type: "links";
  readonly links: readonly WorkThreadLink[];
}

/** Updates the person has read and newer ones have replaced. */
export interface EarlierRow extends Head {
  readonly type: "earlier";
  readonly updates: number;
  /** The rows in it. */
  readonly holds: readonly string[];
  /** They stand under this row. */
  readonly open: boolean;
}

export interface Timeline {
  readonly rows: readonly TimelineRow[];
  /** The asks that are all answered, each with the row further down that has the answer. */
  readonly answeredBelow: ReadonlyMap<string, string>;
}

/** What the thread's head says already. */
const IN_HEAD = new Set<WorkThreadEntry["type"]>(["kind", "title", "tags", "parent"]);
/** Words to read, not one line about what changed. */
const WORDS = new Set<TimelineRow["type"]>(["created", "update", "message", "question", "answers"]);

/**
 * A chat's text that lands this soon after its question went out in one go with it. The question is the shorter work, and
 * until Dec 24 it often passed the text on the way: of 393 questions 66, of which the chat had sent the text first in 64.
 */
const TOGETHER_MS = 5_000;
/** As few updates as one line stands for. */
const FOLDS_FROM = 2;
/** None of the lines is unfolded. */
export const ALL_FOLDED: ReadonlySet<string> = new Set();

/**
 * A thread as it is read, from top to bottom: what was written in the order it was written, and the person's answers where
 * they gave them. In the ask's card, where they stood until Jan 2, 237 of 425 were above something that had been written
 * before them.
 *
 * Of the updates that come one after the other the person reads the first, which answers them, and the newest of each
 * chat, with the newest they read before those that are new to them; the others that were read by `readTo` are one line,
 * unless it is in `opened` or holds the entry `shows`.
 */
export function threadRows(
  entries: readonly WorkThreadEntry[],
  readTo: number,
  opened: ReadonlySet<string> = ALL_FOLDED,
  shows?: string | undefined,
): Timeline {
  const rows: TimelineRow[] = [];
  const asks = new Map<string, { readonly ask: Ask; readonly left: Set<string> }>();
  const given = new Map<string, WorkThreadAnswer>();
  const answeredBelow = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type === "question")
      asks.set(entry.id, { ask: entry, left: new Set(entry.questions.map(({ id }) => id)) });
    if (entry.type === "answer") given.set(`${entry.ask}:${entry.questionId}`, entry.answer);
    else if (entry.type === "sent") {
      const asked = asks.get(entry.ask);
      if (asked === undefined) continue;
      for (const id of entry.questionIds) asked.left.delete(id);
      const at = rows.findIndex(({ id }) => id === entry.ask);
      const first = !answeredBelow.has(entry.ask) && asked.left.size === 0;
      // Nothing was written since it was asked: its card says the answer.
      if (first && !rows.slice(at + 1).some((row) => WORDS.has(row.type))) continue;
      if (!answeredBelow.has(entry.ask)) answeredBelow.set(entry.ask, entry.id);
      rows.push({
        type: "answers",
        id: entry.id,
        at: entry.at,
        by: entry.by,
        ask: asked.ask,
        answers: new Map(
          entry.questionIds.flatMap((id) => {
            const answer = given.get(`${entry.ask}:${id}`);
            return answer === undefined ? [] : [[id, answer] as const];
          }),
        ),
      });
    } else if (entry.type === "update") rows.splice(beforeItsQuestion(rows, entry), 0, entry);
    else if (entry.type === "link") {
      const last = rows.at(-1);
      if (last?.type === "links" && sameAuthor(last.by, entry.by))
        rows[rows.length - 1] = { ...last, links: [...last.links, entry.link] };
      else
        rows.push({
          type: "links",
          id: entry.id,
          at: entry.at,
          by: entry.by,
          links: [entry.link],
        });
    } else if (!IN_HEAD.has(entry.type)) rows.push(entry);
  }
  for (const [id, { left }] of asks) if (left.size > 0) answeredBelow.delete(id);
  const shown = shows === undefined ? undefined : rowWith({ rows, answeredBelow }, entries, shows);
  const isOpen = (line: string, holds: readonly string[]): boolean =>
    opened.has(line) || (shown !== undefined && holds.includes(shown));
  return { rows: folded(rows, readTo, isOpen), answeredBelow };
}

/** Where a chat's `text` goes in what was written before it: ahead of the question it was posted together with, or last. */
function beforeItsQuestion(read: readonly TimelineRow[], text: WorkThreadEntry): number {
  let place = read.length;
  for (let at = read.length - 1; at >= 0; at -= 1) {
    const before = read[at] as TimelineRow;
    if (text.at - before.at > TOGETHER_MS || !sameChat(before.by, text.by)) break;
    if (before.type === "question") place = at;
  }
  return place;
}

const sameChat = (one: WorkThreadAuthor, other: WorkThreadAuthor): boolean =>
  one.kind === "chat" && other.kind === "chat" && one.threadId === other.threadId;
const sameAuthor = (one: WorkThreadAuthor, other: WorkThreadAuthor): boolean =>
  one.kind === "chat" ? sameChat(one, other) : one.kind === other.kind;
const newestOfEach = (rows: readonly TimelineRow[]): Iterable<TimelineRow> =>
  new Map(
    rows.map((row) => [row.by.kind === "chat" ? row.by.threadId : row.by.kind, row]),
  ).values();

/** The rows with each stretch of read updates between two that stay in one line. */
function folded(
  rows: readonly TimelineRow[],
  readTo: number,
  isOpen: (line: string, holds: readonly string[]) => boolean,
): TimelineRow[] {
  const out: TimelineRow[] = [];
  /** Updates, and the lines about what changed between them, since the last words of another kind. */
  let run: TimelineRow[] = [];
  const end = (): void => {
    const updates = run.filter(({ type }) => type === "update");
    // Of what was read, the newest was the last one there as the thread was opened: one that comes now takes nothing away.
    const read = updates.filter(({ at }) => at <= readTo);
    const stay = new Set([updates[0], ...newestOfEach(updates), ...newestOfEach(read)]);
    const last = updates.at(-1);
    let between: TimelineRow[] = [];
    const close = (): void => {
      const count = between.filter(({ type }) => type === "update").length;
      const [first] = between;
      if (count < FOLDS_FROM || first === undefined) out.push(...between);
      else {
        const id = `earlier-${first.id}`;
        const holds = between.map((row) => row.id);
        const open = isOpen(id, holds);
        out.push({ type: "earlier", id, at: first.at, by: first.by, updates: count, holds, open });
        if (open) out.push(...between);
      }
      between = [];
    };
    let over = last === undefined;
    for (const row of run) {
      if (over || stay.has(row) || row.at > readTo) {
        close();
        out.push(row);
      } else between.push(row);
      if (row === last) over = true;
    }
    close();
    run = [];
  };
  for (const row of rows) {
    if (row.type === "update" || !WORDS.has(row.type)) run.push(row);
    else {
      end();
      out.push(row);
    }
  }
  end();
  return out;
}

/** The row that shows an entry: an answer stands in its question's card, or where it was given. */
export function rowWith(
  { rows, answeredBelow }: Timeline,
  entries: readonly WorkThreadEntry[],
  id: string,
): string {
  const at = entries.findIndex((entry) => entry.id === id);
  const entry = entries[at];
  if (entry?.type !== "answer") return answeredBelow.get(id) ?? id;
  const went = entries.find(
    (each, after) =>
      after > at &&
      each.type === "sent" &&
      each.ask === entry.ask &&
      each.questionIds.includes(entry.questionId),
  );
  return rows.find((row) => row.id === went?.id)?.id ?? entry.ask;
}

/** The line a row is folded into; undefined: it stands by itself. */
export const foldOf = (rows: readonly TimelineRow[], id: string): string | undefined =>
  rows.find((row) => row.type === "earlier" && row.holds.includes(id))?.id;

export const earlierText = ({ updates }: EarlierRow): string => `${updates} earlier updates`;

/** An ask in one line: its question, the first of several. */
export function askedText({ questions }: Ask): string {
  const more = questions.length - 1;
  const first = `asked “${questions[0]?.question ?? ""}”`;
  return more === 0 ? `${first}.` : `${first} and ${more} more.`;
}

/** The same one each time: the rows are drawn again only when something of them changed. */
const NO_QUOTES: readonly WorkThreadQuote[] = [];

/**
 * What the chats referred to, by the row it stands under: what came with an answer that a chat recorded for the person
 * stands where that answer does, a place they gave for several answers at once only once.
 */
export function quotesByRow(
  entries: readonly WorkThreadEntry[],
  quotes: Readonly<Record<string, readonly WorkThreadQuote[]>> | undefined,
  rowOf: (entry: string) => string,
): ReadonlyMap<string, readonly WorkThreadQuote[]> {
  const under = new Map<string, readonly WorkThreadQuote[]>();
  for (const { id, type } of quotes === undefined ? [] : entries) {
    const given = quotes?.[id];
    if (given === undefined) continue;
    const row = type === "answer" ? rowOf(id) : id;
    const there = under.get(row) ?? NO_QUOTES;
    const more = given.filter((quote) => !there.some((each) => isSamePlace(each, quote)));
    under.set(row, [...there, ...more]);
  }
  return under;
}

const isSamePlace = (one: WorkThreadQuote, other: WorkThreadQuote): boolean =>
  one.thread === other.thread &&
  one.entry === other.entry &&
  one.chat === other.chat &&
  one.at === other.at &&
  one.words === other.words;

/**
 * The references under a row, without those to what stands right above it: a reply there needs none to say what it
 * answers.
 */
export function referencesOf(
  quotes: readonly WorkThreadQuote[] | undefined,
  thread: WorkThreadId | undefined,
  rows: readonly TimelineRow[],
  at: number,
  rowOf: (entry: string) => string,
): readonly WorkThreadQuote[] {
  if (quotes === undefined) return NO_QUOTES;
  const above = new Set<string>();
  for (let before = at - 1; before >= 0; before -= 1) {
    const row = rows[before] as TimelineRow;
    if (!WORDS.has(row.type)) continue;
    // (An answer given right after its question stands in the question's card.)
    if (row.by.kind !== "person" && row.type !== "question") break;
    above.add(row.id);
    if (row.type === "question") break;
  }
  return quotes.filter(
    (quote) =>
      quote.thread !== thread || quote.entry === undefined || !above.has(rowOf(quote.entry)),
  );
}
