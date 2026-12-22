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
 * Where each row starts, in entries from the first entry read, plus the end of the last row (one more than the rows):
 * from `rowEntryIndices`, with the rows that share an entry index (an entry and the tool groups or notices after it)
 * spread evenly up to the next entry's, so the starts only ever grow. The first row starts at the first entry: the
 * entries before it draw nothing (the session's own records), and counted above the screen they put the thumb of a
 * short chat at 76 % after a 6 pt scroll from the top (the phone's bar-jump reports, Dec 21–22).
 */
export function rowEntryStarts(indices: readonly number[], entries: number): number[] {
  const starts: number[] = [];
  let from = 0;
  while (from < indices.length) {
    const at = from === 0 ? 0 : (indices[from] ?? 0);
    let to = from + 1;
    while (to < indices.length && indices[to] === at) to += 1;
    const next = to < indices.length ? (indices[to] ?? at) : Math.max(entries, at);
    for (let row = from; row < to; row += 1)
      starts.push(at + ((next - at) * (row - from)) / (to - from));
    from = to;
  }
  starts.push(Math.max(entries, indices[indices.length - 1] ?? 0));
  return starts;
}

/** A point `fraction` of the way down row `index`, in entries (`rowEntryStarts`). */
export function entryAt(starts: readonly number[], index: number, fraction: number): number {
  const start = starts[index] ?? 0;
  return start + clamp(fraction) * ((starts[index + 1] ?? start) - start);
}

/**
 * For each row, the index of the entry it starts at among the entries read: an entry's row its own; a row drawn from
 * no single entry (a group of tool calls, a notice, the reply being written) the entry before it, so the indices never
 * go back.
 */
export function rowEntryIndices(
  rows: readonly { readonly kind: string; readonly entry?: { readonly id: string } }[],
  entryIds: readonly string[],
): number[] {
  const at = new Map(entryIds.map((id, index) => [id, index]));
  let last = 0;
  return rows.map((row) => {
    const index =
      row.kind === "entry" && row.entry !== undefined ? at.get(row.entry.id) : undefined;
    if (index !== undefined) last = index;
    return last;
  });
}
