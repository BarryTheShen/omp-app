import type { VirtualItem } from "@tanstack/react-virtual";

/**
 * Where the reader was in each chat left scrolled up, for going back to it: the row at the top of the view and how far
 * into it. A chat left at its end has none and opens at its end. Kept in the tab's session storage, so the page loaded
 * again shows it too: until 2026-12-24 each Reload after an update opened every chat at its end.
 */
export interface ReadingPlace {
  readonly key: VirtualItem["key"];
  readonly into: number;
  /**
   * The rows' measured sizes (TanStack's `takeSnapshot`), so the rows above are drawn at their heights at once; of the
   * chats left last only, and not over a reload.
   */
  readonly sizes?: VirtualItem[];
}

const KEY = "omp-app:reading-places";
const KEPT_PLACES = 40;
/** As many chats as the page keeps (`docs/using.md`). */
const KEPT_SIZES = 8;

/** The chats' places, the one left last at the end. */
export class ReadingPlaces {
  readonly #storage: () => Pick<Storage, "getItem" | "setItem">;
  readonly #places: Map<string, ReadingPlace>;

  constructor(storage: () => Pick<Storage, "getItem" | "setItem">) {
    this.#storage = storage;
    this.#places = new Map(this.#read());
  }

  get(chat: string): ReadingPlace | undefined {
    return this.#places.get(chat);
  }

  /** The reader is there now, or at the chat's end (null). */
  keep(chat: string, place: ReadingPlace | null): void {
    if (place === null && !this.#places.has(chat)) return;
    this.#places.delete(chat);
    if (place !== null) this.#places.set(chat, place);
    let newer = this.#places.size;
    for (const [each, { key, into, sizes }] of this.#places) {
      if (newer > KEPT_PLACES) this.#places.delete(each);
      else if (newer > KEPT_SIZES && sizes !== undefined) this.#places.set(each, { key, into });
      newer -= 1;
    }
    try {
      this.#storage().setItem(
        KEY,
        JSON.stringify([...this.#places].map(([each, { key, into }]) => [each, { key, into }])),
      );
    } catch {
      // No session storage, or a full one: the places last as long as the page.
    }
  }

  #read(): readonly (readonly [string, ReadingPlace])[] {
    try {
      return JSON.parse(this.#storage().getItem(KEY) ?? "[]");
    } catch {
      return [];
    }
  }
}
