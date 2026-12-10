/** When What's new shows itself at launch (`seen.ts` keeps what the phone saw). */
import type { Seen } from "./seen";

/**
 * What What's new shows by itself at launch: `welcome` once on a phone that never saw it (the basics tour offered, the
 * list as it is), `news` with the updates that came since the one seen last (newest first, as `updates` are), or null.
 */
export function shownAtLaunch(
  updates: readonly { readonly id: string }[],
  seen: Seen,
):
  | { readonly kind: "welcome" }
  | { readonly kind: "news"; readonly fresh: readonly string[] }
  | null {
  if (seen.update === null) return seen.basicsOffered ? null : { kind: "welcome" };
  const at = updates.findIndex((update) => update.id === seen.update);
  // The update seen last is gone from the list (renamed): nothing is called new.
  if (at <= 0) return null;
  return { kind: "news", fresh: updates.slice(0, at).map((update) => update.id) };
}
