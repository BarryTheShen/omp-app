import type { AppClient } from "@omp-app/client";
import { SessionFileStore, type SessionRunningChanged } from "@omp-app/contracts";
import { naming, noteHarnesses } from "../chat/harness";
import { follow } from "../follow";

/**
 * Hears each chat whose turn begins or ends, whosever it is: the server tells of omp's to every app, and of the others'
 * apart, once it runs any. Returns the stop.
 */
export function followRunning(
  client: Pick<AppClient, "subscribe" | "onConnectionState" | "harnesses">,
  heard: (change: SessionRunningChanged) => void,
): () => void {
  const stops = [follow(client.subscribe(SessionFileStore, "runningChanged"), heard)];
  let others = false;
  stops.push(
    client.onConnectionState(() => {
      if (others || naming(client).harnesses !== true) return;
      others = true;
      stops.push(
        follow(client.subscribe(SessionFileStore, "otherRunningChanged"), (change) => {
          noteHarnesses([change]);
          heard(change);
        }),
      );
    }),
  );
  return () => {
    for (const stop of stops) stop();
  };
}
