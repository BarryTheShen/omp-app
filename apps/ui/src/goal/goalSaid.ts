import type { GoalAnswer } from "@omp-app/contracts/chat-host";

export type Goal = NonNullable<GoalAnswer["goal"]>;

/** omp's goal states, as the app says them. */
export const GOAL_SAID = {
  active: "Active",
  paused: "Paused",
  "budget-limited": "Out of budget",
  complete: "Done",
  dropped: "Canceled",
} as const satisfies Record<Goal["status"], string>;
