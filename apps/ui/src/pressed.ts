import { keepSameSet } from "./same";

/** A press on its way to the server: what it was made on, and what it makes of it. */
export interface Press<Key, Value> {
  readonly on: Key;
  readonly as: Value;
}

/** The server's word that a thing changed can come a moment after its answer to who changed it, and be drawn later still. */
export const SETTLES_MS = 500;

/** A press this soon after the last one is the other half of a double click. */
const DOUBLE_MS = 350;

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
  #pressedAt = Number.NEGATIVE_INFINITY;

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

  /**
   * Whether a press now is the other half of a double click on the last one. What was pressed changed at once, so that half
   * meets the row that moved up, or the button that takes it back: for a removal nobody can undo, and such buttons.
   */
  readonly double = (): boolean => performance.now() - this.#pressedAt < DOUBLE_MS;

  /** Shows `on` as `as` from now on, and sends it. Rejects as `send` does, with the press taken back. */
  async press<Answer>(on: Key, as: Value, send: () => Promise<Answer>): Promise<Answer> {
    this.#pressedAt = performance.now();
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

/** What was pressed on an item of a list in an order: some of its fields, its place (before another, or last), or gone. */
export type ItemEdit<Fields> =
  | { readonly fields: Fields }
  | { readonly before: string | null }
  | { readonly gone: true };

/** The list as the presses make it, each on what the one before left, as the server will; `set` puts fields into an item. */
export function pressedItems<Item extends { readonly id: string }, Fields>(
  items: readonly Item[],
  presses: readonly Press<string, ItemEdit<Fields>>[],
  set: (item: Item, fields: Fields) => Item,
): readonly Item[] {
  let shown = items;
  for (const { on, as } of presses) {
    const item = shown.find((each) => each.id === on);
    if (item === undefined) continue;
    if ("fields" in as) {
      const next = set(item, as.fields);
      shown = shown.map((each) => (each === item ? next : each));
      continue;
    }
    const rest = shown.filter((each) => each !== item);
    if ("gone" in as) {
      shown = rest;
      continue;
    }
    const at = as.before === null ? -1 : rest.findIndex((each) => each.id === as.before);
    shown = at === -1 ? [...rest, item] : [...rest.slice(0, at), item, ...rest.slice(at)];
  }
  return shown;
}
