import { expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import type { ClientTraceReport } from "@omp-app/contracts";
import { resumed, stepDone, stepMarks, timeWith } from "../src/appTimes";

test("a phase's marks are whole milliseconds from its start, named by step", () => {
  expect(stepMarks(1000.4, { connected: 1180.9, list: 1460.2 })).toEqual({
    connected_ms: 181,
    list_ms: 460,
  });
});

test("a step not reached is left out rather than sent as zero", () => {
  expect(stepMarks(0, { connected: 250, rows: undefined })).toEqual({ connected_ms: 250 });
});

/** A client whose link is in `state`, keeping the trace lines it is given. */
function linkIn(state: AppClient["connectionState"], sent: ClientTraceReport[]): AppClient {
  return {
    connectionState: state,
    port: () => ({
      reportClientTrace: (report: ClientTraceReport) => {
        sent.push(report);
        return Promise.resolve({});
      },
    }),
  } as unknown as AppClient;
}

test("a resume is timed to the link back and the chat read, not to a chat opened later", () => {
  const sent: ClientTraceReport[] = [];
  // The link outlived the background: the resume line goes at once, with nothing that came after it.
  timeWith(linkIn("open", sent));
  resumed();
  stepDone("rows");
  const instant = sent.filter((line) => line.supported.includes("app-resume"));
  expect(instant.map((line) => line.marks)).toEqual([{ still_open: 1 }]);

  // The link dropped: the line waits for the link and the chat read again; a later chat's rows stay out of it.
  sent.length = 0;
  timeWith(linkIn("reconnecting", sent));
  resumed();
  stepDone("rows");
  stepDone("connected");
  stepDone("chat_read");
  expect(sent).toHaveLength(1);
  expect(Object.keys(sent[0]?.marks ?? {}).sort()).toEqual([
    "chat_read_ms",
    "connected_ms",
    "still_open",
  ]);
  expect(sent[0]?.marks.still_open).toBe(0);
});
