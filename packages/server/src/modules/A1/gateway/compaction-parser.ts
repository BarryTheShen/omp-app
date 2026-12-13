import { COMPACTION_LABELS } from "@oh-my-pi/pi-coding-agent/session/compaction/labels";

/**
 * omp's words for a `/compact` that finished in the background (omp 19.5.1, `slash-commands/builtin-lifecycle.ts`,
 * labels from `session/compaction/labels.ts`): a saved compaction prints its method's past tense ("Compacted.",
 * "Shaken.", "Spotlighted.", …), with its token counts after it when known, once omp has written the entry; a failure
 * prints "<method> failed: <reason>" and a cancel "<method> cancelled"; a chat with nothing to compact prints omp's
 * "Nothing to …" reason alone. Those last three are failures. Any other text is not a result: it gives undefined. Only
 * the server reads these words; the browser gets the outcome.
 */
const LABELS: readonly { readonly pending: string; readonly done: string }[] = [
  { pending: "Compaction", done: "Compacted" },
  ...Object.values(COMPACTION_LABELS),
];

export function compactionOutcome(text: string): "saved" | "failed" | undefined {
  for (const { pending, done } of LABELS) {
    if (text === `${done}.` || text.startsWith(`${done}. Tokens: `)) return "saved";
    if (text.startsWith(`${pending} failed`) || text.startsWith(`${pending} cancelled`)) {
      return "failed";
    }
  }
  return text.startsWith("Nothing to ") ? "failed" : undefined;
}
