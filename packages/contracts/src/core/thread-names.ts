/**
 * A Workbench thread that a text names by its id ("the steps are in `my4pqfsty6onxk`") is shown by its name, in every
 * app. The agents write the id, which stays right when the thread gets another name; the person reads what it is about.
 */

import { shortName } from "./chat-mentions";

/** The threads whose ids a text may hold, by id: each one's name, null while only its id is known here. */
export type ThreadNames = ReadonlyMap<string, string | null>;

const ID = "[a-z0-9]{6,32}";
/** In a longer word, a path or an address it is no thread's id. */
const BEFORE = String.raw`[\p{L}\p{N}_/\\.=#@&?%~:-]`;
const AFTER = String.raw`(?![\p{L}\p{N}_/\\=%~-]|\.[\p{L}\p{N}])`;

/** A word that could be a thread's id, as part of a regular expression with the flag `u`. */
export const THREAD_ID_WORD = `(?<!${BEFORE})${ID}${AFTER}`;

const WORDS = new RegExp(THREAD_ID_WORD, "gu");
const STARTS = new RegExp(`^(?:(\`+) ?(${ID}) ?\\1(?!\`)|(${ID})${AFTER})`, "u");
const PART_OF_MORE = new RegExp(`${BEFORE}$`, "u");
const LETTER = /[a-z0-9]/;

/** What could be a thread's id right at the start of a text: in code, or as it is (then see `goesOnFrom`). */
export function threadIdAt(
  text: string,
): { readonly raw: string; readonly id: string; readonly inCode: boolean } | null {
  const found = STARTS.exec(text);
  if (found === null) return null;
  const [raw, , coded, bare = ""] = found;
  return { raw, id: coded ?? bare, inCode: coded !== undefined };
}

/** Whether a word after `before` is the rest of a longer one, of a path or of an address. */
export const goesOnFrom = (before: string): boolean => PART_OF_MORE.test(before);

const words = (text: string): string =>
  text
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.join(" ") ?? "";

/** How far a text right after an id says its thread's name: `my4pqfsty6onxk "The backup"`, or the same in brackets. */
function nameAfter(name: string, after: string): number {
  const [opens = "", bracket = "", quote = ""] = /^,? ?(\(?)(["“]?)/.exec(after) ?? [];
  if (bracket === "" && quote === "") return 0;
  const said = `${opens}${name}${quote === "“" ? "”" : quote}${bracket === "" ? "" : ")"}`;
  return after.startsWith(said) ? said.length : 0;
}

/**
 * What stands for the id of a thread with this name; `before` and `after`: the text around it. A line that says the name
 * already (`"The backup" (my4pqfsty6onxk)`) gets "thread" there, and where the name follows at once it stands for both
 * (`also`: how many letters after the id): never the name twice.
 */
export function threadWords(
  id: string,
  name: string | null,
  before: string,
  after: string,
): { readonly words: string; readonly also: number } {
  const whole = name?.replace(/\s+/g, " ").trim() ?? "";
  if (name === null || whole === "") return { words: id, also: 0 };
  const also = nameAfter(name, after);
  if (also > 0) return { words: shortName(whole), also };
  const line = ` ${words(before.slice(before.lastIndexOf("\n") + 1))} `;
  const said = words(whole);
  // One word may stand on the line for anything else.
  const isThere = said.includes(" ") ? line.includes(` ${said} `) : line.endsWith(` ${said} `);
  return { words: said !== "" && isThere ? "thread" : shortName(whole), also };
}

/**
 * A text with `write` for each thread's id that `pattern` finds, in code or as it is; `nameOf`: the thread's name, null
 * when only its id is known, undefined when it is none's.
 */
export function withThreadIds(
  text: string,
  pattern: RegExp,
  nameOf: (id: string) => string | null | undefined,
  write: (words: string, id: string, written: string) => string,
): string {
  let out = "";
  let from = 0;
  for (const { 0: written, index } of text.matchAll(pattern)) {
    const id = written.replace(/^`+ ?| ?`+$/g, "");
    const name = index < from ? undefined : nameOf(id);
    if (name === undefined) continue;
    const end = index + written.length;
    const { words, also } = threadWords(id, name, text.slice(0, index), text.slice(end));
    out += text.slice(from, index) + write(words, id, written);
    from = end + also;
  }
  return out + text.slice(from);
}

/** A line of plain text with the threads it names by their ids named by their names; null: none is looked for. */
export const withThreadNames = (text: string, names: Pick<ThreadNames, "get"> | null): string =>
  names === null
    ? text
    : withThreadIds(
        text,
        WORDS,
        (id) => names.get(id),
        (words) => words,
      );

/**
 * A text still being written, without what may be the start of a thread's id at its end: letter by letter it stood there
 * for a moment, and then turned into the name.
 */
export function withoutOpenThreadId(text: string, known: ThreadNames | null): string {
  if (known === null) return text;
  let from = text.length;
  while (from > 0 && text.length - from <= 32 && LETTER.test(text.charAt(from - 1))) from -= 1;
  const word = text.slice(from);
  const line = text.slice(text.lastIndexOf("\n", from - 1) + 1, from);
  const ticks = /`+$/.exec(line)?.[0].length ?? 0;
  // The backticks before the word begin a piece of code, unless they end one, or begin a block of it.
  const inCode = ticks > 0 && ticks < 3 && (line.match(/`+/g)?.length ?? 0) % 2 === 1;
  if (word === "" && !inCode) return text;
  for (const id of known.keys())
    if (id.startsWith(word) && (inCode || id !== word))
      return text.slice(0, inCode ? from - ticks : from);
  return text;
}
