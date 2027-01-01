import { USAGE_BUDGET_HOLD_RULE, type UsagePauseHold } from "@omp-app/contracts";
import { atMoment, moment } from "../clock";

/** Whether the hold is the chat's own mark's (#2781 part 3) rather than a usage rule's (#2836). */
const markHold = (percent: number | null, hold: UsagePauseHold): percent is number =>
  percent !== null && hold.rule === undefined;

/** Whether the hold is the chat's own budget's (#14): its own part of its provider's 5-hour window. */
export const budgetHold = (hold: UsagePauseHold): boolean => hold.rule === USAGE_BUDGET_HOLD_RULE;

/**
 * What holds a chat: "at 95% of anthropic's 5-hour limit" for its own mark (#2781 part 3), "at its own part of
 * anthropic's 5-hour window" for its budget (#14), or the condition of the usage rule that holds it, "by a usage rule's
 * hours" (#2836).
 */
export function holdLimitWords(percent: number | null, hold: UsagePauseHold): string {
  if (budgetHold(hold)) return `at its budget for ${hold.providerId}'s 5-hour window`;
  if (markHold(percent, hold)) return `at ${percent}% of ${hold.providerId}'s 5-hour limit`;
  switch (hold.reason ?? "five_hour") {
    case "five_hour":
      return `by a usage rule for ${hold.providerId}'s 5-hour window`;
    case "weekly":
      return `by a usage rule for ${hold.providerId}'s weekly window`;
    case "pace":
      return `by a usage rule for the pace of ${hold.providerId}'s 5-hour window`;
    case "hours":
      return "by the schedule of a usage rule";
  }
}

/** The time a held chat is expected to go on, "2:01 PM"; null with no end known. */
export const heldUntil = ({ until }: UsagePauseHold): string | null =>
  until === null ? null : moment(until);

/** When a held chat goes on: at the hold's expected end, or once a reading says so (no end known). */
export function holdResumeWords(percent: number | null, hold: UsagePauseHold): string {
  if (hold.until !== null) return `resumes ${atMoment(hold.until)}`;
  if (budgetHold(hold)) return "resumes when the window resets";
  return markHold(percent, hold)
    ? `resumes when usage is below ${percent}%`
    : "resumes when the rule's condition ends";
}

/** The paused row's reason for a held chat: "At 95% of anthropic's 5-hour limit · resumes at 14:01". */
export function holdReason(percent: number | null, hold: UsagePauseHold): string {
  const limit = holdLimitWords(percent, hold);
  return `${limit.charAt(0).toUpperCase()}${limit.slice(1)} · ${holdResumeWords(percent, hold)}`;
}
