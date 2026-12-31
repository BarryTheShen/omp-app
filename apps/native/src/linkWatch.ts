/**
 * Keeps the link's state true and brings it back quickly, as the web app's `apps/ui/src/linkCheck.ts` does: a link can
 * die without closing (a phone that slept, a relay that dropped it), and the app would show it connected while what is
 * sent into it is lost. While the app is in front it asks the server how it is every 30 seconds, and when the app comes
 * back to the front: away longer than the server keeps a silent link, it reconnects at once; away 5 seconds or more, it
 * checks before anything else goes on the link (calls made meanwhile wait for the answer); while the link is down, coming
 * back sends the waiting reconnect at once. Behind other apps it goes on for a while (`stayConnected.ts`), its link at
 * rest (`AppClient.rest`). Returns what stops it.
 */
import { type AppClient, answerWithin, linkTrace } from "@omp-app/client";
import { AppFailure, AppPort, LINK_SILENCE_LIMIT_SECONDS } from "@omp-app/contracts";
import { AppState, type AppStateStatus } from "react-native";
import { backInFront, stayChosen, stayOn } from "./stayConnected";

const CHECK_EVERY_MS = 30_000;
const ANSWER_WITHIN_MS = 15_000;
const WAKE_AFTER_MS = 5_000;
const WAKE_ANSWER_WITHIN_MS = 4_000;
/** A link that brought something this recently, in an app that went on behind others, needs no check first. */
const HEARD_JUST_NOW_MS = 10_000;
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
      // `inactive` is the app under Control Center or on its way out: still the one in front.
      if (next === "background") {
        client.rest(true);
        // Without it the app is frozen in a few seconds, as before.
        stayOn().catch(() => undefined);
      }
      return;
    }
    const stayed = backInFront();
    const wentOn = stayed?.wentOn === true;
    client.rest(false);
    const away = awaySince === null ? 0 : Date.now() - awaySince;
    awaySince = null;
    // Whether staying connected works on this phone, in the server's log for each return (no simulator freezes an app).
    if (away >= WAKE_AFTER_MS)
      client.noteTrace({
        marks: {
          away_s: Math.round(away / 1_000),
          went_on: wentOn ? 1 : 0,
          // Without it the app did not stay at all: iOS had not let it play yet, say.
          ...(stayed && { stood_still_s: Math.round(stayed.stoodStillMs / 1_000) }),
          link_open: client.connectionState === "open" ? 1 : 0,
          quiet_s: Math.round((client.quietMs() ?? 0) / 1_000),
          stay_minutes: stayChosen(),
        },
        gaps: [],
        supported: ["app-stay", "native", "react-native"],
      });
    if (away > 0) lastReturn = { at: Date.now(), awayMs: away };
    if (client.connectionState !== "open") {
      client.nudge();
      return;
    }
    // How long the link may have been without anyone to keep it: since its last frame, when the app went on a while.
    const quiet = Math.min(away, client.quietMs() ?? away);
    if (quiet >= SURELY_CLOSED_AFTER_MS) client.reconnectNow("away");
    else if (away >= WAKE_AFTER_MS && !(wentOn && quiet < HEARD_JUST_NOW_MS)) {
      // A spare goes beside the check: if the link died in the background, it is ready when the check gives up.
      client.raceSpare();
      void client.checkLink(answerWithin(WAKE_ANSWER_WITHIN_MS, client.roundTripMs, 4));
    } else check();
  };

  const subscription = AppState.addEventListener("change", onAppState);
  const timer = setInterval(check, CHECK_EVERY_MS);
  // Each lost link, once back, to the server's log and its alarm, tagged as the phone's chat opens are.
  const stopOutages = client.onOutage((report) => {
    const recent =
      lastReturn !== null && Date.now() - lastReturn.at <= RETURN_TOLD_WITHIN_MS
        ? lastReturn
        : null;
    client.noteTrace(
      linkTrace(
        report,
        ["native", "react-native", ...(recent === null ? [] : ["shown"])],
        recent?.awayMs,
      ),
    );
  });
  return () => {
    subscription.remove();
    clearInterval(timer);
    stopOutages();
  };
}
