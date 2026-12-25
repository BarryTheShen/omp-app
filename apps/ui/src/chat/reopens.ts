import type { ChatStore } from "./store";

/** How many times a pane opens a chat afresh by itself after the link came back, before only Try again does. */
export const LINK_REOPENS = 3;

/** A chat live for this long opened well: the next trouble is another one, with its own opens. */
const STEADY_MS = 60_000;

/**
 * A pane's opens made by itself once the link to the server was back, counted per chat: a link that comes back but
 * fails each open again stops after `LINK_REOPENS`. Try again by hand starts the count over, and so does a chat that was
 * live for a while: until 2026-12-24 a page open for days had used up its three on three updates, and the fourth left a
 * window that took nothing and said nothing.
 */
export class LinkReopens {
  #key = "";
  #count = 0;
  #liveSince: number | null = null;

  /** One more open by itself for the chat named `key`: true while fewer than `LINK_REOPENS` were made for it. */
  take(key: string): boolean {
    if (key !== this.#key) {
      this.#key = key;
      this.#count = 0;
    }
    if (this.#liveSince !== null && Date.now() - this.#liveSince >= STEADY_MS) this.#count = 0;
    this.#liveSince = null;
    if (this.#count >= LINK_REOPENS) return false;
    this.#count += 1;
    return true;
  }

  /** Hears when the chat a pane opened goes live; returns the stop. */
  follow(store: Pick<ChatStore, "subscribe" | "getSnapshot">): () => void {
    const look = (): void => {
      if (store.getSnapshot().phase === "live") this.#liveSince ??= Date.now();
    };
    look();
    return store.subscribe(look);
  }

  /** Try again was clicked: the opens by itself count again from none. */
  reset(): void {
    this.#count = 0;
  }
}
