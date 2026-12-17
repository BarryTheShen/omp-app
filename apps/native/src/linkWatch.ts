/**
 * Keeps the link's state true and brings it back quickly, as the web app's `apps/ui/src/linkCheck.ts` does: a link can
 * die without closing (a phone that slept, a relay that dropped it), and the app would show it connected while what is
 * sent into it is lost. While the app is in front it asks the server how it is every 30 seconds, and when the app comes
 * back to the front: away longer than the server keeps a silent link, it reconnects at once; away 5 seconds or more, it
 * checks before anything else goes on the link (calls made meanwhile wait for the answer); while the link is down, coming
 * back sends the waiting reconnect at once. Returns what stops it.
 */
import { type AppClient, answerWithin } from "@omp-app/client";
import { AppFailure, AppPort, LINK_SILENCE_LIMIT_SECONDS } from "@omp-app/contracts";
import { AppState, type AppStateStatus } from "react-native";

const CHECK_EVERY_MS = 30_000;
const ANSWER_WITHIN_MS = 15_000;
const WAKE_AFTER_MS = 5_000;
const WAKE_ANSWER_WITHIN_MS = 4_000;
const SURELY_CLOSED_AFTER_MS = LINK_SILENCE_LIMIT_SECONDS * 1_000;

export function watchLink(client: AppClient): () => void {
  let checking = false;
  let awaySince: number | null = AppState.currentState === "active" ? null : Date.now();

  const check = (): void => {
    if (checking || client.connectionState !== "open" || AppState.currentState !== "active") return;
    checking = true;
    const sentAt = Date.now();
    client
      .port(AppPort)
      .health(
        {},
        { signal: AbortSignal.timeout(answerWithin(ANSWER_WITHIN_MS, client.roundTripMs, 6)) },
      )
      .then(() => client.noteRoundTrip(Date.now() - sentAt))
      .catch((failure: unknown) => {
        // Nothing came back on this link in time, not even another frame: it is dead though open. A frame that came
        // meanwhile says it delivers, slowly (a plane's Wi-Fi).
        const waitedMs = Date.now() - sentAt;
        const quiet = client.quietMs();
        if (
          failure instanceof AppFailure &&
          failure.appError.code === "cancelled" &&
          client.connectionState === "open" &&
          (quiet === undefined || quiet >= waitedMs)
        )
          client.reconnectNow("no-answer", { waitedMs });
      })
      .finally(() => {
        checking = false;
      });
  };

  const onAppState = (next: AppStateStatus): void => {
    if (next !== "active") {
      awaySince ??= Date.now();
      return;
    }
    const away = awaySince === null ? 0 : Date.now() - awaySince;
    awaySince = null;
    if (client.connectionState !== "open") {
      client.nudge();
      return;
    }
    if (away >= SURELY_CLOSED_AFTER_MS) client.reconnectNow("away");
    else if (away >= WAKE_AFTER_MS)
      void client.checkLink(answerWithin(WAKE_ANSWER_WITHIN_MS, client.roundTripMs, 4));
    else check();
  };

  const subscription = AppState.addEventListener("change", onAppState);
  const timer = setInterval(check, CHECK_EVERY_MS);
  return () => {
    subscription.remove();
    clearInterval(timer);
  };
}
