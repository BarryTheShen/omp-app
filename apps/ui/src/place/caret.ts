/** How many frames a chat asked for may take to be drawn (about half a second). */
const FRAMES = 30;

/**
 * The caret for the chat gone to: its message box takes it, once it is there when the chat is still being drawn, if
 * nothing else was asked for meanwhile.
 */
export class Caret {
  readonly #boxes = new Map<string, () => boolean>();
  #wanted: string | null = null;
  #frames = 0;
  #scheduled = false;

  /** A chat's message box; `focusBox` puts the caret in it and says whether it is there now. */
  register(chat: string, focusBox: () => boolean): () => void {
    this.#boxes.set(chat, focusBox);
    if (this.#wanted === chat) this.#try();
    return () => {
      if (this.#boxes.get(chat) === focusBox) this.#boxes.delete(chat);
    };
  }

  request(chat: string): void {
    this.#wanted = chat;
    this.#frames = 0;
    this.#try();
  }

  #try(): void {
    const chat = this.#wanted;
    if (chat === null) return;
    if (this.#boxes.get(chat)?.() === true) {
      this.#wanted = null;
      return;
    }
    if (this.#scheduled) return;
    this.#frames += 1;
    if (this.#frames > FRAMES) {
      this.#wanted = null;
      return;
    }
    this.#scheduled = true;
    requestAnimationFrame(() => {
      this.#scheduled = false;
      this.#try();
    });
  }
}
