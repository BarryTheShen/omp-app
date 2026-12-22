import { MomentsPort, type MomentsRecentArgs, type MomentsSummaryArgs } from "@omp-app/contracts";
import type { MomentLog } from "../../moment-log";
import type { PortRegistration } from "../../registry/ports";

/** The slow moments of the person's apps, read back from their files (`moment-log.ts`). */
export function createMomentsRegistration(log: MomentLog): PortRegistration {
  return {
    port: MomentsPort,
    context: undefined,
    handlers: {
      summary: (args: unknown) => log.summary(args as MomentsSummaryArgs),
      recent: async (args: unknown) => ({ moments: await log.recent(args as MomentsRecentArgs) }),
    },
  };
}
