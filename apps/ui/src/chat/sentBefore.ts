/** Where Up and Down are in what was sent, and what the box held before; null while they go through none of it. */
export interface Browsing {
  /** How many before the end of the list, the newest being 1: older messages read in above do not move it. */
  readonly back: number;
  readonly kept: string;
}

/**
 * One step of Up (-1) or Down (1) through what was sent (`sent`, oldest first), from a box that holds `value`: what it
 * holds then. Null when there is nothing to go through, and the key is the box's own. A box that no longer holds the
 * message the last step put there (it was sent, or changed) starts at the newest again.
 */
export function stepThroughSent(
  sent: readonly string[],
  at: Browsing | null,
  value: string,
  step: 1 | -1,
): { readonly at: Browsing | null; readonly value: string } | null {
  const from = at !== null && sent.at(-at.back) === value ? at : { back: 0, kept: value };
  const back = from.back - step;
  if (back < 0 || sent.length === 0) return null;
  if (back > sent.length) return { at: from, value };
  if (back === 0) return { at: null, value: from.kept };
  return { at: { back, kept: from.kept }, value: sent.at(-back) as string };
}
