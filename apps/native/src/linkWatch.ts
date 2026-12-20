/**
 * Keeps the link's state true and brings it back quickly, as the web app's `apps/ui/src/linkCheck.ts` does: a link can
 * die without closing (a phone that slept, a relay that dropped it), and the app would show it connected while what is
 * sent into it is lost. While the app is in front it asks the server how it is every 30 seconds, and when the app comes
 * back to the front: away longer than the server keeps a silent link, it reconnects at once; away 5 seconds or more, it
 * checks before anything else goes on the link (calls made meanwhile wait for the answer); while the link is down, coming
 * back sends the waiting reconnect at once. Returns what stops it.
 */
import { type AppClient, answerWithin, linkTrace } from "@omp-app/client";
import { AppFailure, AppPort, LINK_SILENCE_LIMIT_SECONDS } from "@omp-app/contracts";
import { AppState, type AppStateStatus } from "react-native";

const CHECK_EVERY_MS = 30_000;
const ANSWER_WITHIN_MS = 15_000;
const WAKE_AFTER_MS = 5_000;
const WAKE_ANSWER_WITHIN_MS = 4_000;
const SURELY_CLOSED_AFTER_MS = LINK_SILENCE_LIMIT_SECONDS * 1_000;
/** A return to the front this recent is told with the outage that followed it, as the web app tells its returns. */
const RETURN_TOLD_WITHIN_MS = 60_000;

export function watchLink(client: AppClient): () => void {
  let checking = false;
  let awaySince: number | null = AppState.currentState === "active" ? null : Date.now();
  let lastReturn: { readonly at: number; readonly awayMs: number } | null = null;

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
      // An answer's round trip goes into `roundTripMs` by itself (the client times every small answer).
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
    if (away > 0) lastReturn = { at: Date.now(), awayMs: away };
    if (client.connectionState !== "open") {
      client.nudge();
      return;
    }
    if (away >= SURELY_CLOSED_AFTER_MS) client.reconnectNow("away");
    else if (away >= WAKE_AFTER_MS) {
      // A spare goes beside the check: if the link died in the background, it is ready when the check gives up.
      client.raceSpare();
      void client.checkLink(answerWithin(WAKE_ANSWER_WITHIN_MS, client.roundTripMs, 4));
    } else check();
  };

  const subscription = AppState.addEventListener("change", onAppState);
  const timer = setInterval(check, CHECK_EVERY_MS);
  // Each lost link, once back, to the server's log and its alarm (the owner, Dec 19: "probes for constant connection
  // drops"), tagged as the phone's chat opens are.
  const stopOutages = client.onOutage((report) => {
    const recent =
      lastReturn !== null && Date.now() - lastReturn.at <= RETURN_TOLD_WITHIN_MS
        ? lastReturn
        : null;
    client
      .port(AppPort)
      .reportClientTrace(
        linkTrace(
          report,
          ["native", "react-native", ...(recent === null ? [] : ["shown"])],
          recent?.awayMs,
        ),
      )
      .catch(() => undefined);
  });
  return () => {
    subscription.remove();
    clearInterval(timer);
    stopOutages();
  };
}
