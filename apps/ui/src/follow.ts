import type { AppClient, AppClientSubscription } from "@omp-app/client";
import type { Port } from "@omp-app/contracts";
import { whenNoneWaits } from "./linkQuiet";

/** Follows one subscription until the returned function runs; one that fails to start is left alone. */
export function follow<Payload>(
  pending: Promise<AppClientSubscription<Payload>>,
  listener: (payload: Payload) => void,
): () => void {
  let active = true;
  let detach: (() => void) | undefined;
  let subscription: AppClientSubscription<Payload> | undefined;
  void pending
    .then((started) => {
      if (!active) {
        void started.unsubscribe().catch(() => undefined);
        return;
      }
      subscription = started;
      detach = started.onEvent(listener);
    })
    .catch(() => undefined);
  return () => {
    active = false;
    detach?.();
    void subscription?.unsubscribe().catch(() => undefined);
  };
}

/**
 * Runs `read` after each outage, once the chats on the screen have what they asked for: on a slow line a list read again
 * at the same time kept a chat as it was before for seconds more (Dec 26). Returns the stop.
 */
export function afterOutage(
  client: Pick<AppClient, "onOutage" | "quietMs" | "callsWaiting">,
  read: () => void,
): () => void {
  let active = true;
  const stop = client.onOutage(() => {
    void whenNoneWaits(client).then(() => {
      if (active) read();
    });
  });
  return () => {
    active = false;
    stop();
  };
}

/**
 * Reads a port's list now, at each of its `changed` events, and after an outage: a server that was replaced meanwhile
 * has no past events to give, so the list stood as it was until the next change. Returns the stop.
 */
export function keepReading<P extends Port>(
  client: Pick<AppClient, "subscribe" | "onOutage" | "quietMs" | "callsWaiting">,
  port: P,
  read: () => void,
): () => void {
  read();
  const stopChanges = follow(client.subscribe(port, "changed" as keyof P["events"]), () => read());
  const stopOutages = afterOutage(client, read);
  return () => {
    stopChanges();
    stopOutages();
  };
}
