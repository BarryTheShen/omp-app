/**
 * What is there goes on when a new answer holds the same: a new object of the same content is news to everything that
 * draws from it (the whole chat list, every text of every open chat).
 */
export const keepSameSet = <T>(now: ReadonlySet<T>, next: ReadonlySet<T>): ReadonlySet<T> =>
  now.size === next.size && [...next].every((each) => now.has(each)) ? now : next;

/** The same for lists of plain values, as the server sends them. */
export const keepSameList = <T>(now: readonly T[], next: readonly T[]): readonly T[] =>
  now.length === next.length && JSON.stringify(now) === JSON.stringify(next) ? now : next;

/** A list without the one of this id; the same list when it has none such. */
export const without = <Id, T extends { readonly id: Id }>(
  now: readonly T[],
  id: Id,
): readonly T[] =>
  now.some((each) => each.id === id) ? now.filter((each) => each.id !== id) : now;
