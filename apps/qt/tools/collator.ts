// The order of names and words for an engine without `Intl` (QuickJS, `core/src/previews.rs`): the web's sorting asks
// `Intl.Collator` with `numeric` and `sensitivity: "base"`, whose order this keeps for the root language: punctuation,
// then numbers by their size, then letters without case or accents. `tools/reader.test.ts` holds it to the real one.
const MARKS = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

/** A text whose plain order is the collator's. */
function keyOf(text: string): string {
  const base = /^[\x20-\x7e]*$/.test(text)
    ? text
    : text.normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");
  return base.toLowerCase().replace(/[0-9]+|[^\p{L}]/gu, (part) => {
    if (/[0-9]/.test(part)) {
      const digits = part.replace(/^0+(?=[0-9])/, "");
      return `\u0003${String.fromCharCode(digits.length)}${digits}`;
    }
    if (/\s/.test(part)) return "\u0001";
    const mark = MARKS.indexOf(part);
    return `\u0002${mark === -1 ? part : String.fromCharCode(mark + 1)}`;
  });
}

export class Collated {
  readonly #keys = new Map<string, string>();
  #key(text: string): string {
    let key = this.#keys.get(text);
    if (key === undefined) {
      key = keyOf(text);
      this.#keys.set(text, key);
    }
    return key;
  }
  readonly compare = (a: string, b: string): number => {
    const [left, right] = [this.#key(a), this.#key(b)];
    return left < right ? -1 : left > right ? 1 : 0;
  };
}

const engine = globalThis as { Intl?: unknown };
if (engine.Intl === undefined) engine.Intl = { Collator: Collated };
