import type { UsageLimitsResult } from "@omp-app/contracts";
import { FIVE_HOUR_MS, fullestWindow, windowOf } from "../ports/A0/usage-rules";

/** From this share of a provider's 5-hour window on, agents begin nothing and pause: the rest is for the person's chats. */
export const AGENTS_UP_TO_PERCENT = 60;

/**
 * Why no job may begin by the last reading of the limits; null: it may. `provider`: the agent's model's; null when it is
 * not known, and the fullest one's window counts.
 */
export function heldBack(
  limits: UsageLimitsResult | undefined,
  provider: string | null,
): string | null {
  if (limits === undefined) return null;
  const used =
    provider === null
      ? fullestWindow(limits, FIVE_HOUR_MS)
      : (windowOf(limits, provider, FIVE_HOUR_MS)?.usedPercent ?? 0);
  if (used < AGENTS_UP_TO_PERCENT) return null;
  return `${Math.floor(used)} % of the 5-hour limit is used: the rest is left to your own chats. It begins once the limit starts again.`;
}
