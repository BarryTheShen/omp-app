import type { AppClient } from "@omp-app/client";
import { DevicesPort, type PairingRequest } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { afterOutage } from "../follow";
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
    const read = (): void => {
      changedFirst = false;
      client
        .port(DevicesPort)
        .list({})
        .then(
          (overview) => alive && !changedFirst && setRequests(overview.requests),
          () => undefined,
        );
    };
    const stopList = whenLinkQuiet(client, () => {
      if (!changedFirst) read();
    });
    // A request made while the link was down, or before the server was replaced, comes by no `changed`.
    const stopOutages = afterOutage(client, read);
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
      stopOutages();
      stop?.();
    };
  }, [client]);
  return requests;
}
