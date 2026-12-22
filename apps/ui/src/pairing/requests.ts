import type { AppClient } from "@omp-app/client";
import { DevicesPort, type PairingRequest } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { whenLinkQuiet } from "../linkQuiet";

/**
 * The requests to pair waiting for an answer, kept current by the devices port's `changed`; none on an older server.
 * The web's prompt and the iPhone app's read them alike. The list (every device, 5 KB) is read once the page's opening
 * work is through (`whenLinkQuiet`); a request made meanwhile comes by `changed` at once.
 */
export function usePairingRequests(client: AppClient): readonly PairingRequest[] {
  const [requests, setRequests] = useState<readonly PairingRequest[]>([]);
  useEffect(() => {
    let alive = true;
    let stop: (() => void) | undefined;
    let changedFirst = false;
    const stopList = whenLinkQuiet(client, () => {
      client
        .port(DevicesPort)
        .list({})
        .then(
          (overview) => alive && !changedFirst && setRequests(overview.requests),
          () => undefined,
        );
    });
    client
      .subscribe(DevicesPort, "changed", {
        onEvent: (list) => {
          changedFirst = true;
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
      stopList();
      stop?.();
    };
  }, [client]);
  return requests;
}
