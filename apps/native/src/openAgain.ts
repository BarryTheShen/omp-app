/**
 * When a chat that could not open is opened again by itself: once the link is back. One the link was lost under goes
 * again as soon as a link is open, which may be now (a spare one took over). One the server refused over a working link
 * waits for the next return of the link, as it would be refused the same way: it was asked again after each round trip,
 * without end, its reason and Retry on screen for a moment each time, and each try of a new chat started another omp.
 */
import { type AppClient, LinkLost } from "@omp-app/client";

/** Calls `again` then, at most once for each return of the link; returns the stop. */
export function openAgain(
  client: Pick<AppClient, "onConnectionState">,
  failure: unknown,
  again: () => void,
): () => void {
  let away = failure instanceof LinkLost;
  // The state as it is now is told at once.
  return client.onConnectionState(({ state }) => {
    if (state !== "open") away = true;
    else if (away) {
      away = false;
      again();
    }
  });
}
