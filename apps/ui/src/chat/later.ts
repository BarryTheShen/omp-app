/** What Send later offers, on the web and on the phone: no DOM, React's hooks only. */
import type { AppClient } from "@omp-app/client";
import type { TaskWhen, UsageLimitsResult } from "@omp-app/contracts";
import { clock, clockAt, weekday } from "../clock";
import { useLimits } from "../dashboard/limits";

export interface LaterChoice {
  readonly label: string;
  /** When that is, where the app knows it. */
  readonly detail: string | null;
  /** When the message goes; "reply" puts it in omp's own queue, behind the reply under way (Ctrl+Enter). */
  readonly when: TaskWhen | "reply";
}

const HOUR_MS = 60 * 60_000;

export function laterChoices({
  now,
  working,
  tasks,
  resets,
  resetsAt,
}: {
  readonly now: number;
  /** omp works on a reply. */
  readonly working: boolean;
  /** The message can wait as a task: words alone, in a chat that has its first message. */
  readonly tasks: boolean;
  /** The app knows when that limit resets: a chat whose accounts are omp's. */
  readonly resets: boolean;
  /** When the 5-hour window of the chat's provider resets, where it is known. */
  readonly resetsAt: string | null;
}): readonly LaterChoice[] {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return [
    ...(working ? [{ label: "After this reply", detail: null, when: "reply" } as const] : []),
    ...(tasks
      ? [
          { label: "When this chat is idle", detail: null, when: { kind: "free" } } as const,
          ...(resets
            ? [
                {
                  label: "When the limit resets",
                  detail: resetsAt === null ? null : clock(resetsAt),
                  when: { kind: "reset" },
                } as const,
              ]
            : []),
          {
            label: "In 1 hour",
            detail: clock(now + HOUR_MS),
            when: { kind: "at", at: now + HOUR_MS },
          } as const,
          {
            label: "Tomorrow",
            // With its day: after midnight "tomorrow" is read either way.
            detail: `${weekday(tomorrow.getTime())} ${clockAt(9)}`,
            when: { kind: "at", at: tomorrow.getTime() },
          } as const,
        ]
      : []),
  ];
}

/** When the 5-hour window of `provider` resets, as omp reported it last. */
export function limitReset(
  limits: UsageLimitsResult | null,
  provider: string | null,
): string | null {
  if (limits?.state !== "ready") return null;
  return (
    limits.providers
      .find((each) => each.providerId === provider)
      ?.windows.find((window) => window.durationMs === 5 * HOUR_MS)?.resetsAt ?? null
  );
}

/** The choices for an open menu. */
export function useLaterChoices(
  client: AppClient,
  provider: string | null,
  what: { readonly working: boolean; readonly tasks: boolean; readonly resets: boolean },
): readonly LaterChoice[] {
  const { result, now } = useLimits(client, "usage");
  return laterChoices({ ...what, now: now.getTime(), resetsAt: limitReset(result, provider) });
}
