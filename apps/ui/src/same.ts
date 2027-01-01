/**
 * What is there goes on when a new answer holds the same: a new object of the same content is news to everything that
 * draws from it (the whole chat list, every text of every open chat).
 */
export const keepSameSet = <T>(now: ReadonlySet<T>, next: ReadonlySet<T>): ReadonlySet<T> =>
  now.size === next.size && [...next].every((each) => now.has(each)) ? now : next;

/** The same for lists of plain values, as the server sends them. */
export const keepSameList = <T>(now: readonly T[], next: readonly T[]): readonly T[] =>
  now.length === next.length && JSON.stringify(now) === JSON.stringify(next) ? now : next;

/** The same for what is known by a name or an id, each a plain value. */
export const keepSameMap = <K, V>(
  now: ReadonlyMap<K, V>,
  next: ReadonlyMap<K, V>,
): ReadonlyMap<K, V> =>
  now.size === next.size && [...next].every(([key, value]) => now.get(key) === value) ? now : next;
