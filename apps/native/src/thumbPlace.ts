/**
 * Where the chat's scroll thumb sits (`chatThumb.tsx`), counted in session entries: the entries above the first row on
 * screen, out of the whole chat's. The entries not read yet come from the server's count with each window
 * (`olderEntries`). A window read in above moves entries from that count to the list one for one, and a row measured
 * at a new height changes no count, so neither moves the thumb.
 */

export interface ThumbInput {
  /** The entry the first row on screen starts at (its index in the entries read), and the next row's. */
  readonly firstEntry: number;
  readonly nextEntry: number;
  /** How much of that first row is above the screen's top (0 to 1). */
  readonly firstHidden: number;
  /** The entries the rows on screen cover. */
  readonly shownEntries: number;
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
  const shown = Math.max(1, Math.min(input.shownEntries, total));
  const size = clamp(shown / total);
  if (input.atEnd) return { at: 1, size };
  if (input.atTop && older === 0) return { at: 0, size };
  const step = Math.max(1, input.nextEntry - input.firstEntry);
  const above = older + input.firstEntry + clamp(input.firstHidden) * step;
  return { at: clamp(above / Math.max(1, total - shown)), size };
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
