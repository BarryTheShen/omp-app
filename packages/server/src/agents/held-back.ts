import type { UsageLimitsResult } from "@omp-app/contracts";
import { FIVE_HOUR_MS, fullestWindow, windowOf } from "../ports/A0/usage-rules";

/** From this share of a provider's 5-hour window on, agents begin nothing and pause: the rest is for the person's chats. */
export const AGENTS_UP_TO_PERCENT = 60;

/** Why no job may begin while an omp update has every chat wait. */
export const CHATS_ARE_HELD = "Chats are paused. The job starts when they continue.";

/** The reading that counts once `next` came: one that failed says nothing about what is used, so the last good one stays. */
export function lastGood(
  before: UsageLimitsResult | undefined,
  next: UsageLimitsResult,
): UsageLimitsResult | undefined {
  return next.state === "ready" ? next : before;
}

/**
 * Why no job may begin by the last reading of the limits; null: it may. `provider`: the agent's model's; null when it is
 * not known, and the fullest one's window counts. A window that started again since the reading holds nothing back.
 */
export function heldBack(
  reading: UsageLimitsResult,
  provider: string | null,
  now: number,
): string | null {
  const limits: UsageLimitsResult =
    reading.state === "ready"
      ? {
          ...reading,
          providers: reading.providers.map((each) => ({
            ...each,
            windows: each.windows.filter(
              ({ resetsAt }) => resetsAt === null || Date.parse(resetsAt) > now,
            ),
          })),
        }
      : reading;
  const used =
    provider === null
      ? fullestWindow(limits, FIVE_HOUR_MS)
      : (windowOf(limits, provider, FIVE_HOUR_MS)?.usedPercent ?? 0);
  if (used < AGENTS_UP_TO_PERCENT) return null;
  return `${Math.floor(used)} % of the 5-hour limit is used, and the rest is reserved for your own chats. The job starts when the limit resets.`;
}
