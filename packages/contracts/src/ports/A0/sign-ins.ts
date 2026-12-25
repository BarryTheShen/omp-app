import { z } from "zod";

/**
 * When the providers' sign-ins end: a section of the status hub's scope `threads`, which every chat of both apps
 * follows. A sign-in like Claude's ends a set time after it was made, however much it is used, and every chat on the
 * provider stops then; the apps say it some days before, in the chats it is about, and offer to sign in again. A
 * provider is here only when it says when its sign-in ends; another key or account of it that goes on takes it out.
 */
export const SIGN_INS_SECTION = "sign-ins";
export const SignInEnd = z.object({
  /** omp's id of the provider, as a chat's model has it. */
  provider: z.string(),
  /** What it is called in a sentence (`providerWord`): `Claude`. */
  name: z.string(),
  endsAt: z.number(),
});
export type SignInEnd = z.infer<typeof SignInEnd>;
export const SignInEnds = z.array(SignInEnd);

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** A sign-in's end is said this long before, and once more a day before. */
const WARN_BEFORE_MS = [3 * DAY_MS, DAY_MS] as const;

/** A warning that was given or put off: the end it was about, and how long before it (`WARN_BEFORE_MS`; 0: signed in again). */
export const SignInWarned = z.object({ endsAt: z.number(), before: z.number() });
export type SignInWarned = z.infer<typeof SignInWarned>;

/**
 * The warning a sign-in's end calls for now; null while it is far off, once it is past, and when `given` was this one or
 * a later one. The end of one sign-in moves by some hours as its tokens are made anew: less than a day is the same one.
 */
export function signInWarning(
  endsAt: number,
  now: number,
  given?: SignInWarned | undefined,
): SignInWarned | null {
  const left = endsAt - now;
  const before = WARN_BEFORE_MS.findLast((ms) => left <= ms);
  if (left <= 0 || before === undefined) return null;
  if (given !== undefined && Math.abs(given.endsAt - endsAt) < DAY_MS && given.before <= before)
    return null;
  return { endsAt, before };
}

/** How long until a sign-in ends: `in 3 days`, `in 20 hours`, `in less than an hour`. */
export function signInEndsIn(endsAt: number, now: number): string {
  const hours = Math.round((endsAt - now) / HOUR_MS);
  if (hours >= 36) return `in ${Math.round(hours / 24)} days`;
  if (hours >= 2) return `in ${hours} hours`;
  return hours === 1 ? "in an hour" : "in less than an hour";
}
