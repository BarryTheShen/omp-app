import { type Goal, type KnownWord, lookUp } from "@omp-app/contracts/chat";

const SAID: Record<KnownWord<Goal["status"]>, string> = {
  active: "Active",
  paused: "Paused",
  "budget-limited": "Out of budget",
  complete: "Done",
  dropped: "Canceled",
};

/** How a goal stands, as the app says it. */
export const goalSaid = ({ status }: Goal): string => lookUp(SAID, status, status);
