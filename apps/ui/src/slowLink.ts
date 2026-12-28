import type { AppClient } from "@omp-app/client";

/**
 * A link where a large window takes seconds (a relay across a border, a plane's Wi-Fi): checks answered in over 400 ms,
 * tries that took over 1.5 s to be welcomed, or large answers arriving under 2 MB a second (as text). A chat's windows
 * are read small on it: 512 KB took 13 to 31 s over a cross-border link, and a 1 MB older window held a desktop page's
 * open for a minute on a link whose delay looked fast (Dec 19).
 */
export function slowLink(
  client: Pick<AppClient, "roundTripMs" | "welcomeMs" | "kbPerSecond">,
): boolean {
  return (
    (client.roundTripMs ?? 0) > 400 ||
    (client.welcomeMs ?? 0) > 1_500 ||
    (client.kbPerSecond ?? Number.POSITIVE_INFINITY) < 2_048
  );
}
