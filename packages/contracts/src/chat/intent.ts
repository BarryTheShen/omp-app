/** The argument in which a model says what a call is for. */
export const INTENT_FIELD = "i";

/** An intent's label: what stands before its first colon ("Reading: the plan" → "Reading"), else all of it. */
export function toolIntentLabel(intent: string): string {
  const colon = intent.search(/:(?=\s|$)/);
  return colon > 0 ? intent.slice(0, colon).trim() || intent : intent;
}
