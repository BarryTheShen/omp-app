import type { ClientTraceReport } from "@omp-app/contracts";
import type { OutageReport } from "./client";

/**
 * An outage as the server's debug log keeps it (a `link` trace, which the server's alarm counts as a drop): what lost
 * the link (`report.cause`), how long each step took, then `tags` (the device's kind and engine, and how it came back:
 * `shown`, `awake`), and how long it was away before (`awayMs`) when it came back just before the outage.
 */
export function linkTrace(
  report: OutageReport,
  tags: readonly string[],
  awayMs?: number,
): ClientTraceReport {
  return {
    marks: {
      outage_ms: report.outageMs,
      to_welcome_ms: report.toWelcomeMs,
      tries: report.tries,
      failed_tries: report.failedTries,
      stalled_tries: report.stalledTries,
      open_ms: report.openMs,
      welcome_ms: report.welcomeMs,
      streams: report.streams,
      resume_ms: report.resumeMs,
      ...(report.closeCode === undefined ? {} : { close_code: report.closeCode }),
      ...(report.quietMs === undefined ? {} : { quiet_ms: report.quietMs }),
      ...(report.bufferedBytes === undefined ? {} : { buffered_bytes: report.bufferedBytes }),
      ...(report.waitedMs === undefined ? {} : { waited_ms: report.waitedMs }),
      ...(report.spare === true ? { spare: 1 } : {}),
      ...(report.slowestMs === undefined ? {} : { slowest_ms: report.slowestMs }),
      ...(awayMs === undefined ? {} : { away_ms: awayMs }),
    },
    gaps: [],
    supported: [
      "link",
      report.cause,
      ...tags,
      // A tag takes lowercase letters, digits and dashes only (`ClientTraceReport`): `slowest-a0-chatsession-events`.
      ...(report.slowestStream === undefined
        ? []
        : [
            `slowest-${report.slowestStream.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`.slice(
              0,
              64,
            ),
          ]),
    ],
  };
}
