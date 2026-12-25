import { keepSameSet } from "./same";

/** A press on its way to the server: what it was made on, and what it makes of it. */
export interface Press<Key, Value> {
  readonly on: Key;
  readonly as: Value;
}

/** The server's word that a thing changed can come a moment after its answer to who changed it, and be drawn later still. */
export const SETTLES_MS = 500;

/**
 * What the person pressed and the server has not answered for yet: the screen shows it at the press. On a far link the
 * answer takes 0.3 to 1 s, in which the press looked missed and was made again (the owner unpinned ten chats that way, Dec
 * 25). Once the answer is in, what the server has shows in its place; refused, it is as it was again, and whoever pressed
 * says why.
 */
export class Pressed<Key, Value> {
  #now: readonly Press<Key, Value>[] = [];
  readonly #lanes = new Map<Key | null, Promise<unknown>>();
  readonly #listeners = new Set<() => void>();
  readonly #oneLane: boolean;

  /**
   * Presses on one thing go to the server in their order, each once the one before is answered. With `oneLane` all do:
   * for changes that name the revision they were made on, where two at once refuse each other.
   */
  constructor({ oneLane = false }: { readonly oneLane?: boolean } = {}) {
    this.#oneLane = oneLane;
  }

  readonly getSnapshot = (): readonly Press<Key, Value>[] => this.#now;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Shows `on` as `as` from now on, and sends it. Rejects as `send` does, with the press taken back. */
  async press<Answer>(on: Key, as: Value, send: () => Promise<Answer>): Promise<Answer> {
    const press = { on, as };
    this.#set([...this.#now, press]);
    const lane = this.#oneLane ? null : on;
    const answer = (this.#lanes.get(lane) ?? Promise.resolve()).then(send);
    const over = answer.catch(() => undefined);
    this.#lanes.set(lane, over);
    const letGo = (): void => this.#set(this.#now.filter((each) => each !== press));
    try {
      const answered = await answer;
      setTimeout(letGo, SETTLES_MS);
      return answered;
    } catch (failure) {
      letGo();
      throw failure;
    } finally {
      if (this.#lanes.get(lane) === over) this.#lanes.delete(lane);
    }
  }

  #set(now: readonly Press<Key, Value>[]): void {
    this.#now = now;
    for (const listener of this.#listeners) listener();
  }
}

/** A set as the presses make it: each puts its thing in, or takes it out. */
export function pressedSet<Key>(
  set: ReadonlySet<Key>,
  presses: readonly Press<Key, boolean>[],
): ReadonlySet<Key> {
  if (presses.length === 0) return set;
  const next = new Set(set);
  for (const { on, as } of presses) {
    if (as) next.add(on);
    else next.delete(on);
  }
  return keepSameSet(set, next);
}
