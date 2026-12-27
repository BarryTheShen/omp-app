/** How long after its last move a mouse over the chat list still counts as aiming at something there. */
const AIMS_MS = 2_000;

/**
 * Whether somebody aims at something in the chat list, so that the rows of its helpers hold still: a mouse moves over it,
 * or a finger is on it. A mouse that only lies there holds nothing up. Its own store, so that only those rows draw again.
 */
export class ListHold {
  #held = false;
  #movedAt = 0;
  #rests: ReturnType<typeof setTimeout> | undefined;
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly get = (): boolean => this.#held;

  readonly set = (held: boolean): void => {
    clearTimeout(this.#rests);
    this.#rests = undefined;
    if (held === this.#held) return;
    this.#held = held;
    for (const listener of this.#listeners) listener();
  };

  /** A mouse moved over the list. */
  readonly moved = (): void => {
    this.#movedAt = performance.now();
    if (this.#rests !== undefined) return;
    this.set(true);
    this.#wait(AIMS_MS);
  };

  #wait(ms: number): void {
    this.#rests = setTimeout(() => {
      const left = this.#movedAt + AIMS_MS - performance.now();
      if (left > 0) this.#wait(left);
      else this.set(false);
    }, ms);
  }
}
