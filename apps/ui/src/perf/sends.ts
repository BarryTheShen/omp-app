import type { AppClient } from "@omp-app/client";
import { AppFailure } from "@omp-app/contracts";

/** A send not taken by the server within this long counts as lost (the server's alarm tells of every lost send). */
export const SEND_LOST_MS = 120_000;

/** What was to be sent was taken back before any of it went out: no send, and nothing lost. */
export class TakenBack extends Error {}

/** Why a send did not go through, in the words the alarm tells it with (`noteSend` takes letters and spaces). */
export type SendLost = "no connection" | "no answer" | "refused";

function whyLost(client: AppClient, failure: unknown): SendLost {
  if (failure instanceof AppFailure && failure.appError.code !== "unavailable") return "refused";
  return client.connectionState === "open" ? "no answer" : "no connection";
}

/**
 * Times a send from the press until the server took it (`taking` settled well): the slow-load and lost-send alarm
 * (`client.noteSend`). One that failed, or was not taken within {@link SEND_LOST_MS}, counts as lost, once, with why;
 * one that failed for good is a line of its own in the server's log (`send-failed`); one `TakenBack` is told of nowhere.
 * Returns `taking` unchanged.
 */
export function timedSend<T>(client: AppClient, kind: string, taking: Promise<T>): Promise<T> {
  const started = Date.now();
  let told = false;
  const tell = (why?: SendLost): void => {
    if (told) return;
    told = true;
    clearTimeout(lost);
    const ms = Date.now() - started;
    client.noteSend(why === undefined ? kind : `${kind} ${why}`, ms, why === undefined);
  };
  // A timer that ran late is a device that slept with the send out: not a lost send (a laptop shut mid-send reported
  // one as it woke, 2026-12-19). It is told when it settles, if it does, and dropped there too (`CallTimes`).
  const lost = setTimeout(() => {
    if (Date.now() - started > SEND_LOST_MS + 30_000) told = true;
    else tell(client.connectionState === "open" ? "no answer" : "no connection");
  }, SEND_LOST_MS);
  taking.then(
    () => tell(),
    (failure: unknown) => {
      if (failure instanceof TakenBack) {
        told = true;
        clearTimeout(lost);
        return;
      }
      const why = whyLost(client, failure);
      client.noteTrace({
        marks: { ms: Date.now() - started },
        gaps: [],
        supported: [
          "send-failed",
          ...[kind, why].map((words) => words.replaceAll(" ", "-")),
          failure instanceof AppFailure ? failure.appError.code : "error",
        ],
      });
      tell(why);
    },
  );
  return taking;
}
