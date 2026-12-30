/**
 * Where the chat's scroll thumb sits (`chatThumb.tsx`), counted in session entries: the entries above the screen's
 * top, and those between its top and its bottom, out of the whole chat's. The entries not read yet come from the
 * server's count with each window (`olderEntries`). A window read in above moves entries from that count to the list
 * one for one, and a row measured at a new height changes no count, so neither moves the thumb.
 *
 * Both edges are counted part-way into the row they cut (`entryAt`), so a scroll of a few points moves the thumb a few
 * points. Counting whole entries at the bottom made the thumb's size and place swing when one tall reply came into or
 * left view (the phone's chat-thumb reports, Dec 14–19: 8 % to 42 % of the track on a 9 pt scroll).
 */

export interface ThumbInput {
  /** The screen's top and bottom, in entries from the first entry read (`entryAt`). */
  readonly top: number;
  readonly bottom: number;
  /** The entries read, and the ones above them not read yet (null: not known yet). */
  readonly entries: number;
  readonly olderEntries: number | null;
  /** The list is at its end, or at its very top with nothing older. */
  readonly atEnd: boolean;
  readonly atTop: boolean;
}

export interface ThumbPlace {
  /** Where the thumb is on its track: 0 at the top, 1 at the bottom. */
  readonly at: number;
  /** How much of the track it covers (before the shortest length is applied). */
  readonly size: number;
}

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

export function thumbPlace(input: ThumbInput): ThumbPlace {
  const older = input.olderEntries ?? 0;
  const total = Math.max(1, older + input.entries);
  const shown = Math.min(total, Math.max(0, input.bottom - input.top));
  const size = clamp(shown / total);
  if (input.atEnd) return { at: 1, size };
  if (input.atTop && older === 0) return { at: 0, size };
  const travel = total - shown;
  return { at: travel <= 0 ? 0 : clamp((older + input.top) / travel), size };
}

/**
 * The thumb of a chat that is read whole and whose rows are all measured, placed as iOS places its own bar. Counted in
 * entries it went by what the rows happen to hold: with a dozen steps folded into one line between two messages, 37 pt
 * of scrolling took it from the top to the middle (each of the 36 jumps the phones told of, Dec 21–30, was in a chat
 * read whole).
 */
export function pointPlace(offset: number, view: number, content: number): ThumbPlace {
  const room = content - view;
  return {
    at: room <= 0 ? 0 : clamp(offset / room),
    size: content <= 0 ? 1 : clamp(view / content),
  };
}

/** How long the thumb stays after the list comes to rest. */
export const SHOWN_MS = 900;

/** By what the thumb is placed: asked as it comes up, and kept while it shows, or it would jump under the reader's finger. */
export class ThumbWay {
  #points = false;
  #until = Number.NEGATIVE_INFINITY;

  /** Whether by points (`pointPlace`). `whole`: the chat is read whole, and each of its rows is measured. */
  byPoints(now: number, whole: () => boolean): boolean {
    if (now > this.#until) this.#points = whole();
    this.#until = now + SHOWN_MS;
    return this.#points;
  }
}

interface RowLayout {
  readonly y: number;
  readonly height: number;
}

/**
 * The rows at the screen's two edges (`top` and `bottom` in the rows' own points), by where the rows stand now. The list's
 * own answer (`near`) is of its last look, which a scroll event can be ahead of: it said row 9 with row 14 at the top,
 * and the thumb went 13 % up its track and back (the phone's bar-jump reports, 2026-12-23).
 */
export function rowsAt(
  layout: (row: number) => RowLayout | undefined,
  count: number,
  near: number,
  top: number,
  bottom: number,
): { readonly start: number; readonly end: number } {
  const under = (row: number, y: number): boolean => {
    const at = layout(row);
    return at !== undefined && at.y + at.height <= y;
  };
  let start = Math.max(0, Math.min(near, count - 1));
  while (start > 0 && (layout(start)?.y ?? 0) > top) start -= 1;
  while (start < count - 1 && under(start, top)) start += 1;
  let end = start;
  while (end < count - 1 && under(end, bottom)) end += 1;
  return { start, end };
}

/** The longest an event is taken for a late one: should the content be higher for good than what is counted, it is learnt. */
const LATE_MS = 250;

/**
 * Tells the scroll events that were on their way as the rows were laid out anew: they say where the list stood among the
 * places before, and iOS moves the list along with its rows a moment after. Placed among the new ones, the thumb went a
 * third up its track and back (the phone's bar-jump reports, 2026-12-29). Such an event has the content's height from
 * before, so what the content is higher than the app's own count of it is another than it was.
 */
export class LateEvents {
  #over = Number.NaN;
  #since: number | null = null;

  /** `over`: by how much the content is higher, in this event, than the header, the rows and the foot are now. */
  isLate(over: number, now: number): boolean {
    if (Math.abs(over - this.#over) > 1) {
      this.#since ??= now;
      if (now - this.#since < LATE_MS) return true;
    }
    this.#over = over;
    this.#since = null;
    return false;
  }
}

/** A move of the thumb this much of its track by itself is a jump. */
const JUMP = 0.08;

/**
 * Whether the thumb went elsewhere than the list did, which moved `moved` points of the `room` it can scroll: in a chat
 * hardly longer than the screen a few points are much of the track.
 */
export const thumbJumped = (
  was: ThumbPlace,
  now: ThumbPlace,
  moved: number,
  room: number,
): boolean =>
  Math.abs(now.at - was.at) > JUMP + (room <= 0 ? 1 : Math.min(1, Math.abs(moved) / room));

/** A row of the list as the thumb counts it: one that draws a session entry holds it. */
export interface CountedRow {
  readonly kind: string;
  readonly entry?: { readonly id: string };
}

/** Each entry's place among those read, by its id; counted anew only from where the entries changed. */
export class EntryPlaces {
  #entries: readonly { readonly id: string }[] = [];
  readonly #places = new Map<string, number>();

  of(entries: readonly { readonly id: string }[]): ReadonlyMap<string, number> {
    if (entries !== this.#entries) {
      let from = 0;
      while (from < entries.length && entries[from] === this.#entries[from]) from += 1;
      for (let at = from; at < entries.length; at += 1)
        this.#places.set((entries[at] as { readonly id: string }).id, at);
      this.#entries = entries;
    }
    return this.#places;
  }
}

/** The transcript as the thumb counts it: its rows, each entry's place (`EntryPlaces`), and how many are read. */
export interface CountedRows {
  readonly rows: readonly CountedRow[];
  readonly places: ReadonlyMap<string, number>;
  readonly entries: number;
}

const ownPlace = ({ rows, places }: CountedRows, index: number): number | undefined => {
  const row = rows[index];
  return row?.kind === "entry" && row.entry !== undefined ? places.get(row.entry.id) : undefined;
};

/**
 * The place of the entry a row starts at: an entry's row its own; a row drawn from no single entry (a group of tool
 * calls, a notice, the reply being written) that of the entry before it, so the places never go back.
 */
export function rowEntry(counted: CountedRows, index: number): number {
  for (let row = Math.min(index, counted.rows.length - 1); row >= 0; row -= 1) {
    const place = ownPlace(counted, row);
    if (place !== undefined) return place;
  }
  return 0;
}

/**
 * Where a row starts, in entries from the first entry read (past the last row: its end). Rows that share an entry (an
 * entry and the tool groups or notices after it) are spread evenly up to the next entry's, so the starts only ever
 * grow. The first row starts at the first entry: the entries before it draw nothing (the session's own records), and
 * counted above the screen they put the thumb of a short chat at 76 % after a 6 pt scroll from the top (the phone's
 * bar-jump reports, Dec 21–22).
 *
 * Counted for the row asked about alone, from its neighbours: the thumb moves with every scroll event, also the ones a
 * reply makes as it grows, and every row's start was worked out for each.
 */
function rowStart(counted: CountedRows, index: number): number {
  const { rows, entries } = counted;
  const place = rowEntry(counted, index);
  if (index >= rows.length) return Math.max(entries, place);
  let from = index;
  while (from > 0 && rowEntry(counted, from - 1) === place) from -= 1;
  let to = index + 1;
  while (to < rows.length && (ownPlace(counted, to) ?? place) === place) to += 1;
  const start = from === 0 ? 0 : place;
  const next = to < rows.length ? rowEntry(counted, to) : Math.max(entries, place);
  return start + ((next - start) * (index - from)) / (to - from);
}

/** A point `fraction` of the way down row `index`, in entries. */
export function entryAt(counted: CountedRows, index: number, fraction: number): number {
  const start = rowStart(counted, index);
  return start + clamp(fraction) * (rowStart(counted, index + 1) - start);
}
