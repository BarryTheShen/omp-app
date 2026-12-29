/**
 * The correction iOS's keyboard still holds for the last word as a button takes the text out of a field. It puts it into
 * the field a moment later, and the whole text with it: a message just sent stood in its box again, "havent" now "haven’t",
 * and was sent a second time (2026-12-29). That change is the keyboard's, not the reader's: the field stays empty.
 */
export class LateCorrection {
  #text = "";
  #at = 0;
  #keyboardGone = false;

  /** A button took `text` out of the field. `keyboardGone`: and put the keyboard away, so nobody types there. */
  took(text: string, keyboardGone = false): void {
    this.#text = text;
    this.#at = Date.now();
    this.#keyboardGone = keyboardGone;
  }

  /** Whether `next`, which the emptied field now says it holds, is that correction. */
  is(next: string): boolean {
    const after = Date.now() - this.#at;
    if (after < COMMIT_MS && this.#keyboardGone) return true;
    // The reader's next message begins with a letter.
    if (after >= RETURN_MS || next.length < 2) return false;
    const kept = this.#text.replace(/\S+(\s+\S+)?\s*$/, "");
    return kept === ""
      ? after < COMMIT_MS && sharesLetters(this.#text, next)
      : next.startsWith(kept);
  }
}

/** How soon the keyboard does it, also while the app is busy with what was sent. */
const COMMIT_MS = 500;
/** The longest a text that comes back but for its last two words is taken for it: nobody has typed it again by then. */
const RETURN_MS = 2_000;

/** Whether at least half the letters of a word or two are in what they became ("doen" and "down", "omw" and "On my way!"). */
function sharesLetters(words: string, became: string): boolean {
  const left = [...became.toLowerCase()];
  const letters = [...words.toLowerCase().replace(/\s+/g, "")];
  const shared = letters.filter((letter) => {
    const at = left.indexOf(letter);
    if (at !== -1) left.splice(at, 1);
    return at !== -1;
  });
  return shared.length > 0 && shared.length * 2 >= letters.length;
}
