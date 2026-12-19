import type { AppClient } from "@omp-app/client";

/** A send not taken by the server within this long counts as lost (the server's alarm tells of every lost send). */
export const SEND_LOST_MS = 120_000;

/**
 * Times a send from the press until the server took it (`taking` settled well): the slow-load and lost-send alarm
 * (`client.noteSend`). One that failed, or was not taken within {@link SEND_LOST_MS}, counts as lost, once. Returns
 * `taking` unchanged.
 */
export function timedSend<T>(client: AppClient, kind: string, taking: Promise<T>): Promise<T> {
  const started = Date.now();
  let told = false;
  const tell = (ms: number | null): void => {
    if (told) return;
    told = true;
    clearTimeout(lost);
    client.noteSend(kind, ms);
  };
  const lost = setTimeout(() => tell(null), SEND_LOST_MS);
  taking.then(
    () => tell(Date.now() - started),
    () => tell(null),
  );
  return taking;
}
