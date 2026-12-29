/**
 * What a provider refuses a request with, in the sentences the app reads: signed out, a limit and until when, a model that
 * is gone, a chat too long for its model. pi passes on each provider's own words, and of the time a limit opens again often
 * nothing: that stands in the answer's headers or in an event.
 *
 * It is said before pi hears it, so the chat's file, its helpers and pi itself have the same words. pi reads them to
 * decide what it does by itself: it asks again after a short wait, where the provider's own words stay, and sums up a chat
 * that is too long, which it knows by "exceeds the context window".
 */
import {
  type Api,
  isContextOverflow,
  isRetryableAssistantError,
  type Model,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { providerWord, signedOutWords, usedUpWords, withWait } from "@omp-app/contracts/chat-host";
import { modelGoneWords } from "../../chat-program/model-gone";
import type { SignIns } from "./sign-ins";

/** What came with a refusal beside its words. */
export interface Refusal {
  readonly status?: number;
  /** By their names in small letters. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** pi asks again by itself for some seconds; a longer wait is a limit that is used up. */
const PI_WAITS_MS = 60_000;

const NO_SIGN_IN = /^(?:No API key (?:found )?for|Provider is not configured:)/;
const SIGN_IN_AGAIN = /\bsign(?:ing)? in again\b/i;
/** Renewing the token failed: refused, and not for want of a network or by a server that is down. */
const NOT_RENEWED =
  /^OAuth refresh failed for .*(?:invalid_grant|refresh_token_|unauthori[sz]ed|\b40[013]\b)/is;
const LIMIT =
  /usage[_ ]limit|rate[_ ]limit|too many requests|quota|resource[_ ]?exhausted|\ballowance\b/i;
const NO_SUCH_MODEL =
  /model_not_found|"not_found_error".*\bmodel: |is not a valid model ID|no endpoints found for |models?\W+\S+ (?:does not exist|is not found|was not found)|\bmodel is not supported\b/is;

/** A chat of this provider's has no sign-in; by the name its sign-in has in the app's list, which the app looks it up by. */
export function signedOutOf(models: ModelRuntime, id: string): string {
  const provider = models.getProvider(id);
  return signedOutWords(providerWord(id, provider?.auth.oauth?.name ?? provider?.name));
}

/** Has every request to `models` fail in the app's words. */
export function tellInOurWords(models: ModelRuntime, signIns: SignIns): void {
  const ask = models.streamSimple.bind(models);
  models.streamSimple = (model, context, request) => {
    let refusal: Refusal = {};
    const stream = ask(model, context, {
      ...request,
      onResponse: async (response, of) => {
        refusal = response;
        await request?.onResponse?.(response, of);
      },
      onProviderStreamEvent: async (event, of) => {
        refusal = { ...refusal, ...refusalIn(event) };
        await request?.onProviderStreamEvent?.(event, of);
      },
    });
    const push = stream.push.bind(stream);
    stream.push = (event) => {
      if (event.type === "error" && event.reason === "error") {
        const { error } = event;
        const signedOut = signedOutOf(models, model.provider);
        const words = inWords(error.errorMessage ?? "", {
          model,
          name: providerWord(model.provider, models.getProvider(model.provider)?.name),
          signedIn: models.isUsingOAuth(model.provider),
          signedOut,
          refusal,
        });
        if (words === signedOut) signIns.refused(model.provider);
        error.errorMessage = words;
      }
      push(event);
    };
    return stream;
  };
}

/** What a stream says of a refusal in an event (OpenAI's, whose answer over a socket has no headers). */
function refusalIn(event: unknown): Refusal {
  const { type, status, error, headers, response } = event as {
    readonly type?: string;
    readonly status?: number;
    readonly error?: Resets;
    readonly headers?: Refusal["headers"];
    readonly response?: { readonly error?: Resets };
  };
  if (type !== "error" && type !== "response.failed") return {};
  const { resets_at: at, resets_in_seconds: after } = error ?? response?.error ?? {};
  const seconds = after ?? (at === undefined ? undefined : at - Date.now() / 1_000);
  return {
    ...(status === undefined ? {} : { status }),
    headers: { ...headers, ...(seconds !== undefined && { "retry-after": String(seconds) }) },
  };
}

interface Resets {
  readonly resets_at?: number;
  readonly resets_in_seconds?: number;
}

/** The app's words for a request that failed with these of the provider's or pi's; those, where the app has none. */
export function inWords(
  said: string,
  {
    model,
    name,
    signedIn,
    signedOut,
    refusal,
    now = Date.now(),
  }: {
    readonly model: Pick<Model<Api>, "provider" | "id" | "name" | "contextWindow">;
    /** The provider in a sentence. */
    readonly name: string;
    /** By an account and not by a key, which nobody can sign in to again. */
    readonly signedIn: boolean;
    /** What is said once it is not. */
    readonly signedOut: string;
    readonly refusal: Refusal;
    readonly now?: number;
  },
): string {
  const answered = refusal.status ?? 0;
  const status = answered >= 400 ? answered : Number(/^(?:.{0,40}\()?(\d{3})\b/.exec(said)?.[1]);
  if (
    NO_SIGN_IN.test(said) ||
    NOT_RENEWED.test(said) ||
    (signedIn && (status === 401 || SIGN_IN_AGAIN.test(said)))
  )
    return signedOut;
  if (status === 429 || LIMIT.test(said)) {
    const wait = askedWait(said, refusal.headers ?? {}, now);
    if (wait === null) return wordsOf(said);
    return wait > PI_WAITS_MS ? usedUpWords(name, wait, now) : withWait(wordsOf(said), wait);
  }
  const tooLong = { stopReason: "error", errorMessage: said, provider: model.provider };
  if (isContextOverflow(tooLong as never)) {
    const window = model.contextWindow.toLocaleString("en-US");
    return `This chat is too long for ${model.name}: it exceeds the context window of ${window} tokens.`;
  }
  if (NO_SUCH_MODEL.test(said)) return modelGoneWords(`${model.provider}/${model.id}`);
  return wordsOf(said);
}

/**
 * What a provider answered, `503: {"error":{"type":"server_error","message":"Try later"}}` to pi, as a sentence; as it is
 * where it says none, or where pi, which reads the words for it, would no more try again or try in vain.
 */
function wordsOf(said: string): string {
  const at = said.indexOf("{");
  if (at < 0) return said;
  let body: Answer;
  try {
    body = JSON.parse(said.slice(at));
  } catch {
    return said;
  }
  const { message, type, code } = body.error ?? body;
  if (typeof message !== "string" || message === "") return said;
  const kind = type ?? code;
  const status = said.slice(0, at).replace(/[\s:]+$/, "");
  const words = `${status} ${message}${typeof kind === "string" ? ` (${kind})` : ""}`.trim();
  return triesAgain(words) === triesAgain(said) ? words : said;
}

interface Answer {
  readonly message?: unknown;
  readonly type?: unknown;
  readonly code?: unknown;
  readonly error?: Answer;
}

const triesAgain = (errorMessage: string): boolean =>
  isRetryableAssistantError({ stopReason: "error", errorMessage } as never);

const DAY = 86_400;
const HOUR = 3_600;
const MINUTE = 60;

/** `1d 2h 3m 4.5s` in seconds, whichever of them there are. */
const SPAN = "((?:\\d+d)?\\s?(?:\\d+h)?\\s?(?:\\d+m(?!s))?\\s?(?:[\\d.]+s)?)";
const IN_SPAN = new RegExp(`(?:retry in|resets in|"retryDelay"\\s*:\\s*")\\s*${SPAN}`, "i");

function secondsOf(span: string): number {
  let seconds = 0;
  for (const [, count, unit] of span.matchAll(/([\d.]+)([dhms])/gi))
    seconds +=
      Number(count) * ({ d: DAY, h: HOUR, m: MINUTE, s: 1 }[unit?.toLowerCase() ?? "s"] ?? 0);
  return seconds;
}

/** How long the provider asks to wait, in milliseconds: the longest it names; null where it names none. */
function askedWait(
  said: string,
  headers: NonNullable<Refusal["headers"]>,
  now: number,
): number | null {
  const waits: number[] = [];
  const add = (ms: number): void => {
    if (Number.isFinite(ms) && ms > 0) waits.push(ms);
  };
  const until = (seconds: string | undefined): void => add(Number(seconds) * 1_000 - now);
  add(Number(headers["retry-after-ms"]));
  const after = headers["retry-after"] ?? "";
  add(Number.isNaN(Number(after)) ? Date.parse(after) - now : Number(after) * 1_000);
  if (headers["anthropic-ratelimit-unified-status"] === "rejected")
    until(headers["anthropic-ratelimit-unified-reset"]);
  for (const window of ["primary", "secondary"])
    if (Number(headers[`x-codex-${window}-used-percent`]) >= 100)
      until(headers[`x-codex-${window}-reset-at`]);
  add(Number(/"X-RateLimit-Reset"\s*:\s*"?(\d{13})\b/i.exec(said)?.[1]) - now);
  until(/"resets_at"\s*:\s*(\d{10})\b/.exec(said)?.[1]);
  add(Number(/try again in ~?(\d+) min/i.exec(said)?.[1]) * MINUTE * 1_000);
  add(Number(/requested (\d+)s retry delay/.exec(said)?.[1]) * 1_000);
  add(secondsOf(IN_SPAN.exec(said)?.[1] ?? "") * 1_000);
  return waits.length === 0 ? null : Math.max(...waits);
}
