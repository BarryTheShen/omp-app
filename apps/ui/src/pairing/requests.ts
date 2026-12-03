import type { AppClient } from "@omp-app/client";
import { DevicesPort, type PairingRequest } from "@omp-app/contracts";
import { useEffect, useState } from "react";

/**
 * The requests to pair waiting for an answer, kept current by the devices port's `changed`; none on an older server.
 * The web's prompt and the iPhone app's read them alike.
 */
export function usePairingRequests(client: AppClient): readonly PairingRequest[] {
  const [requests, setRequests] = useState<readonly PairingRequest[]>([]);
  useEffect(() => {
    let alive = true;
    let stop: (() => void) | undefined;
    client
      .port(DevicesPort)
      .list({})
      .then(
        (overview) => alive && setRequests(overview.requests),
        () => undefined,
      );
    client
      .subscribe(DevicesPort, "changed", {
        onEvent: (list) => {
          if (alive) setRequests(list.requests);
        },
      })
      .then(
        (subscription) => {
          if (alive) stop = () => void subscription.unsubscribe();
          else void subscription.unsubscribe();
        },
        () => undefined,
      );
    return () => {
      alive = false;
      stop?.();
    };
  }, [client]);
  return requests;
}
