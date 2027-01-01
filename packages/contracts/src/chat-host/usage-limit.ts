/**
 * A limit of a provider's that is used up, as a reply that failed for it says it. omp puts the time the provider asks to
 * wait at the end of the provider's words; another harness's chat says it so too, in words of the app's. The server reads
 * it (`waitOf`), and goes on with the chat once the limit opens again.
 */

const NOTE = "retry-after-ms=";
const WAIT = new RegExp(`\\b${NOTE}(\\d+)\\b`);

/** The wait a failed reply says its provider asks for, in milliseconds; null where it says none. */
export function waitOf(errorMessage: string): number | null {
  const wait = WAIT.exec(errorMessage)?.[1];
  return wait === undefined ? null : Number(wait);
}

/** The same without it, as a person reads them: they are told when the chat goes on in words of the app's. */
export const withoutWait = (errorMessage: string): string => errorMessage.replace(WAIT, "").trim();

/**
 * The same for the person, in whose app a time has a form of its own and the hour where they are: the words were written
 * where the server is. `moment`: when in a sentence; `saidAt`: when the reply failed.
 */
export function usedUpFor(
  errorMessage: string,
  saidAt: number,
  moment: (at: number) => string,
): string {
  const wait = waitOf(errorMessage);
  const words = withoutWait(errorMessage);
  return wait === null ? words : words.replace(OPENS, `${OPENS_AGAIN} ${moment(saidAt + wait)}.`);
}

/** A failed reply's words with the wait its provider asks for. */
export const withWait = (words: string, waitMs: number): string =>
  waitOf(words) === null ? `${words} ${NOTE}${Math.max(0, Math.ceil(waitMs))}` : words;

const OPENS_AGAIN = "It opens again";
const OPENS = new RegExp(`${OPENS_AGAIN} on [^.]+\\.`);
const WHEN = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});

/** What a chat says whose provider's limit is used up; `name`: the provider in a sentence (`providerWord`). */
export const usedUpWords = (name: string, waitMs: number, now = Date.now()): string =>
  withWait(
    `The limit of your ${name} account is used up. ${OPENS_AGAIN} on ${WHEN.format(now + waitMs)}.`,
    waitMs,
  );
