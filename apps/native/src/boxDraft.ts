/**
 * The message box and the chat's kept text (`ChatDraft`): the kept text comes into the box when the chat opens, this
 * phone's copy at once and the server's once it answers, unless something was typed meanwhile. From then on every change
 * of the box is kept, and a text another device saved, sent or cleared shows in it while the box still shows what was
 * kept.
 */
import type { ChatDraft } from "../../ui/src/chat/drafts";

export interface DraftedBox {
  /** The text in the box now. */
  readonly text: () => string;
  /** Puts a kept text in the box. */
  readonly take: (text: string) => void;
}

type Kept = Pick<ChatDraft, "load" | "change" | "rewriteHere" | "follow">;

export class BoxDraft {
  readonly #draft: Kept;
  /** The text the draft holds; null until it has been read, in a box that began empty or with a new chat's text. */
  #holds: string | null = null;
  /** What was typed before that. */
  #typed = "";
  #stopped = false;
  #stopFollowing: (() => void) | undefined;

  /**
   * `shown`: what the box starts with that this draft was given before (the text the app remembers of a chat looked at
   * earlier). It is no newly typed text and gives way to what the draft answers: another device may have sent it or
   * written on since. One not written to the server yet is the draft's own answer.
   */
  constructor(draft: Kept, box: DraftedBox, shown: string) {
    this.#draft = draft;
    let untouched = shown;
    if (shown !== "") this.#holds = shown;
    const early = (kept: string) => {
      if (this.#stopped || shown !== "" || box.text() !== "") return;
      untouched = kept;
      this.#holds = kept;
      box.take(kept);
    };
    void draft.load(early).then((kept) => {
      if (this.#stopped) return;
      const typed = box.text();
      if (typed === untouched) {
        this.#holds = kept;
        if (kept !== typed) box.take(kept);
      } else {
        this.#holds = typed;
        if (typed !== kept) draft.change(typed);
      }
      this.#stopFollowing = draft.follow((before, next) => {
        if (box.text() !== before) return;
        this.#holds = next;
        box.take(next);
      });
    });
  }

  /** The box shows `text` now. */
  changed(text: string): void {
    if (this.#holds === text) return;
    if (this.#holds === null) {
      // The server has not said yet what it holds, so nothing is written there; but a line that stands still can take
      // longer than he stays, and what he typed until then was nowhere.
      if (this.#typed === text) return;
      this.#typed = text;
      void this.#draft.rewriteHere(() => this.#typed);
      return;
    }
    this.#holds = text;
    this.#draft.change(text);
  }

  stop(): void {
    this.#stopped = true;
    if (this.#holds === null && this.#typed !== "") this.#draft.change(this.#typed);
    this.#stopFollowing?.();
  }
}
