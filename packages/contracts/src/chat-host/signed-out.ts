/**
 * A provider that is signed out, said the same everywhere. omp says it in several ways, with its terminal's commands and
 * file names; the chat host says it in the words here, as a chat opens and when a message is refused. The apps know all
 * of them (`signedOutOf`) and put Sign in beside them.
 */

/** Providers a person knows by another name than omp's: by omp's id, and by how omp's name for them starts. */
const KNOWN_AS: Readonly<Record<string, string>> = {
  anthropic: "Claude",
  "openai-codex": "ChatGPT",
};
const LISTED_AS: readonly (readonly [RegExp, string])[] = [
  [/^Anthropic \(Claude/, "Claude"],
  [/^ChatGPT /, "ChatGPT"],
];

/** Apps that are out know only these words, and would show no Sign in for others: they can change once every app knows both. */
const SIGNED_OUT = " is signed out on the app's computer.";
const SIGNED_OUT_NEXT = " is signed out on the server.";
const WHAT_NOW = "Sign in to continue this chat, or select another model.";

/** What omp's name for a provider's sign-in comes down to in a sentence: `Claude`, `GitHub Copilot`. */
export const signInWord = (listed: string): string =>
  LISTED_AS.find(([start]) => start.test(listed))?.[1] ?? listed.replace(/ \(.*$/, "");

/** What a provider is called in a sentence; `listed` is omp's name for its sign-in, when it has one. */
export const providerWord = (id: string, listed?: string): string =>
  KNOWN_AS[id] ?? (listed === undefined ? id : signInWord(listed));

/** What a chat says whose model's provider is signed out. */
export const signedOutWords = (name: string): string => `${name}${SIGNED_OUT} ${WHAT_NOW}`;

export interface SignedOut {
  /** The provider: `Claude`. */
  readonly name: string;
  /** The one account that was signed out, by its email; without it, nobody is signed in to the provider. */
  readonly account?: string;
  /** What happened: `Claude is signed out`. */
  readonly title: string;
  /** What to do about it. */
  readonly text: string;
}

/**
 * The sign-in a failure or a notice says is missing; null for any other text. Beside the words above, omp's own: a
 * message refused or a turn ended for want of a key, and its notice as one of the accounts is signed out.
 */
export function signedOutOf(text: string): SignedOut | null {
  const own = Math.max(text.indexOf(SIGNED_OUT), text.indexOf(SIGNED_OUT_NEXT));
  const name =
    own > 0
      ? text.slice(0, own)
      : /^No API key (?:found )?for (?:provider: )?([\w.-]*\w)/.exec(text)?.[1];
  if (name !== undefined) {
    const word = own > 0 ? name : providerWord(name);
    return { name: word, title: `${word} is signed out`, text: WHAT_NOW };
  }
  const [, listed, account] =
    /^(?:An? )?(.+?) account(?: (\S+))? was signed out automatically\./.exec(text) ?? [];
  if (listed === undefined) return null;
  const word = signInWord(listed);
  return {
    name: word,
    ...(account === undefined ? {} : { account }),
    title: `Your ${word} account${account === undefined ? "" : ` ${account}`} was signed out`,
    text: "Sign in again to use it.",
  };
}
