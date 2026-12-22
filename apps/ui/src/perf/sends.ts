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
  const tell = (showed: boolean): void => {
    if (told) return;
    told = true;
    clearTimeout(lost);
    client.noteSend(kind, Date.now() - started, showed);
  };
  // A timer that ran late is a device that slept with the send out: not a lost send (a laptop shut mid-send reported
  // one as it woke, 2026-12-19). It is told when it settles, if it does, and dropped there too (`CallTimes`).
  const lost = setTimeout(() => {
    if (Date.now() - started > SEND_LOST_MS + 30_000) told = true;
    else tell(false);
  }, SEND_LOST_MS);
  taking.then(
    () => tell(true),
    () => tell(false),
  );
  return taking;
}
