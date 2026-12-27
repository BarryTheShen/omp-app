import type { AssistantMessage, SessionEntry } from "@omp-app/contracts/chat";
import {
  EntryRows,
  endsRun,
  type FailureRow,
  foldTries,
  groupRows,
  latestFailure,
  liveRows,
  noticePlaces,
  type RowSource,
  saidOnce,
  type TranscriptRow,
  workingInGroup,
} from "./rows";

/**
 * How many of the newest entries are worked out again whenever the entries change: a message just sent gives way to
 * omp's copy of it, and one read from the stream to the file's.
 */
const RECENT = 24;

/** Whether two things hold the same fields, each the same thing. */
function sameFields(a: object, b: object): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.is(a[key as keyof typeof a], b[key as keyof typeof b]))
  );
}

const sameItems = <T>(a: readonly T[], b: readonly T[], same: (a: T, b: T) => boolean): boolean =>
  a.length === b.length && a.every((item, index) => same(item, b[index] as T));

/** Whether a row draws what the row under its key drew before. */
export function sameRow(was: TranscriptRow, now: TranscriptRow): boolean {
  if (was === now) return true;
  switch (now.kind) {
    case "stream": {
      if (was.kind !== "stream" || was.pending !== now.pending) return false;
      // A part of a reply (its text ahead of a group) is made anew with every word of the rest.
      const { content: before, ...replied } = was.message;
      const { content, ...reply } = now.message;
      return sameFields(replied, reply) && sameItems(before, content, Object.is);
    }
    case "tools":
      return (
        was.kind === "tools" &&
        was.first === now.first &&
        sameItems(was.tools, now.tools, Object.is)
      );
    case "toolgroup":
      return (
        was.kind === "toolgroup" &&
        was.busy === now.busy &&
        sameItems(was.items, now.items, (a, b) => a === b || sameFields(a, b))
      );
    case "shell":
      return was.kind === "shell" && sameFields(was.run, now.run);
    default:
      // An entry, a failure, a notice or "thinking…": the same one, under the same key.
      return sameFields(was, now);
  }
}

const callIds = (message: AssistantMessage): string[] =>
  message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : []));

/** The tool calls a row draws. */
function callsIn(row: TranscriptRow): readonly string[] {
  switch (row.kind) {
    case "toolgroup":
      return row.items.flatMap((item) => (item.kind === "call" ? [item.id] : []));
    case "tools":
      return row.tools.map((tool) => tool.toolCallId);
    case "stream":
      return callIds(row.message);
    case "entry":
      return row.entry.type === "message" && row.entry.message.role === "assistant"
        ? callIds(row.entry.message as AssistantMessage)
        : [];
    default:
      return [];
  }
}

/**
 * Whether a row reads the same of `now` as it did of `was`: what is known by tool call id (the results, the tools running
 * now), a new map with every result that comes and every word a tool says, of which each row reads its own calls only.
 */
export const readsSame = <T>(
  row: TranscriptRow,
  was: ReadonlyMap<string, T>,
  now: ReadonlyMap<string, T>,
): boolean => was === now || callsIn(row).every((id) => was.get(id) === now.get(id));

/**
 * A transcript's rows as its chat goes on, only what is new worked out: a reply being written changes many times a
 * second, and working every row out again took 10 to 20 ms each time on a phone in a chat of 2,700 entries. A row that
 * draws what it drew before stays the same object, so its view is not drawn again: before, every message on screen was,
 * with every word of the reply (Dec 22).
 */
export class TranscriptRows {
  /** A group's key by each of its calls: it keeps its row as it grows at either end (`groupToolRuns`). */
  readonly #keys: Map<string, string>;
  #entries: readonly SessionEntry[] = [];
  #notices: RowSource["notices"] = [];
  #hasOlder = false;
  #grouping = true;
  /** The rows of all but the newest entries, how many entries that is, and the newest ones' after them. */
  #old = new EntryRows(false);
  #oldCount = 0;
  #recent = new EntryRows(this.#old);
  /** The rows drawn for good: no entry to come changes them, up to the last old row that ends a run of tool calls. */
  #settled: TranscriptRow[] = [];
  #settledFrom = 0;
  #taken = new Set<string>();
  /** The rows after them as drawn last, by key, and all of them. */
  #tail: ReadonlyMap<string, TranscriptRow> = new Map();
  #rows: readonly TranscriptRow[] = [];
  #latest: FailureRow | null = null;

  constructor(keys: Map<string, string> = new Map()) {
    this.#keys = keys;
  }

  /** The rows for what the chat holds now; `grouping`: each run of tool calls drawn as one card. */
  update(source: RowSource, grouping: boolean): readonly TranscriptRow[] {
    let before = this.#tail;
    if (!this.#goesOn(source, grouping)) {
      before = new Map(this.#rows.map((row) => [row.key, row]));
      this.#begin(source.hasOlder, grouping);
    }
    if (source.entries !== this.#entries || source.notices !== this.#notices)
      this.#take(source, before);
    const open = foldTries([
      ...this.#old.rows.slice(this.#settledFrom),
      ...this.#recent.rows,
      ...liveRows(source, this.#recent),
    ]);
    const drawn = grouping
      ? workingInGroup(groupRows(open, this.#keys, this.#taken, new Set()))
      : open;
    const tail = drawn.map((row) => keep(before, row));
    this.#tail = new Map(tail.map((row) => [row.key, row]));
    const rows = this.#withLatest([...this.#settled, ...tail], latestFailure(source, this.#recent));
    // Nothing moved (a tool said something its card does not show): the list is told of nothing.
    if (!sameItems(this.#rows, rows, Object.is)) this.#rows = rows;
    return this.#rows;
  }

  /** Whether `source` is this chat gone on: the entries worked out for good still lead its own. */
  #goesOn({ entries, notices, hasOlder }: RowSource, grouping: boolean): boolean {
    if (hasOlder !== this.#hasOlder || grouping !== this.#grouping) return false;
    if (notices !== this.#notices && !this.#old.fits(notices)) return false;
    if (entries === this.#entries) return true;
    if (entries.length < this.#oldCount) return false;
    for (let at = 0; at < this.#oldCount; at += 1)
      if (entries[at] !== this.#entries[at]) return false;
    return true;
  }

  #begin(hasOlder: boolean, grouping: boolean): void {
    this.#entries = [];
    this.#notices = [];
    this.#hasOlder = hasOlder;
    this.#grouping = grouping;
    this.#old = new EntryRows(hasOlder);
    this.#oldCount = 0;
    this.#recent = new EntryRows(this.#old);
    this.#settled = [];
    this.#settledFrom = 0;
    this.#taken = new Set();
  }

  #take(
    { entries, notices }: Pick<RowSource, "entries" | "notices">,
    before: ReadonlyMap<string, TranscriptRow>,
  ): void {
    this.#entries = entries;
    this.#notices = notices;
    const places = noticePlaces(notices);
    for (const entry of entries.slice(this.#oldCount, -RECENT)) {
      this.#old.add(entry, places);
      this.#oldCount += 1;
    }
    this.#recent = new EntryRows(this.#old);
    for (const entry of entries.slice(this.#oldCount)) this.#recent.add(entry, places);
    const rows = this.#old.rows;
    let until = rows.length;
    // What the next entry can still change: a run of tool calls goes on, a request fails once more.
    const open = (row: TranscriptRow): boolean =>
      row.kind === "failure" || (this.#grouping && !endsRun(row));
    while (until > this.#settledFrom && open(rows[until - 1] as TranscriptRow)) until -= 1;
    const more = foldTries(rows.slice(this.#settledFrom, until));
    const drawn = this.#grouping ? groupRows(more, this.#keys, this.#taken, this.#taken) : more;
    for (const row of drawn) this.#settled.push(keep(before, row));
    this.#settledFrom = until;
  }

  /** The rows with the failure that is the chat's last word saying so. */
  #withLatest(rows: TranscriptRow[], failure: FailureRow | null): readonly TranscriptRow[] {
    const at = failure === null ? -1 : rows.findLastIndex((row) => row.kind === "failure");
    const row = rows[at];
    if (failure === null || row?.kind !== "failure") {
      this.#latest = null;
      return rows;
    }
    const latest = { ...row, latest: true };
    if (this.#latest === null || !sameRow(this.#latest, latest)) this.#latest = latest;
    rows[at] = this.#latest;
    return saidOnce(rows, failure);
  }
}

/** The row drawn under this key before, when this one draws the same. */
function keep(before: ReadonlyMap<string, TranscriptRow>, row: TranscriptRow): TranscriptRow {
  const was = before.get(row.key);
  return was !== undefined && sameRow(was, row) ? was : row;
}
