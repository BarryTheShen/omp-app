import type { AppClient } from "@omp-app/client";
import { ChatSessionPort } from "@omp-app/contracts";
import { useEffect } from "react";
import { lastSeen, useLastSeen } from "../lastSeen";
import { hoursAhead } from "./ompUpdates";

const kept = lastSeen("server-zone", (zone) => (typeof zone === "string" ? zone : undefined));

/**
 * By how many hours this device's clock is ahead of the server's (`hoursAhead`). The server names its time zone with
 * its usage rules, which go by it; as it was read last at once, then asked.
 */
export function useHoursAhead(client: AppClient): number | null {
  const [zone, showZone] = useLastSeen(kept);
  useEffect(() => {
    let alive = true;
    client
      .port(ChatSessionPort)
      .usageRules({})
      .then(
        ({ timeZone }) => alive && showZone(timeZone),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, showZone]);
  return hoursAhead(zone);
}
