import type { AppClient, ConnectionState } from "@omp-app/client";
import type { ClientTraceReport } from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { OPEN_STUCK_MS, watchOpen } from "./openWatch";

/** A client whose link state the test sets, and whose traces it keeps. */
function fakeClient(state: ConnectionState) {
  const listeners = new Set<(event: { state: ConnectionState }) => void>();
  const traces: ClientTraceReport[] = [];
  const client = {
    onConnectionState(listener: (event: { state: ConnectionState }) => void) {
      listeners.add(listener);
      listener({ state });
      return () => listeners.delete(listener);
    },
    port: () => ({
      reportClientTrace: async (report: ClientTraceReport) => {
        traces.push(report);
        return null;
      },
    }),
  } as unknown as AppClient;
  return {
    client,
    traces,
    set: (next: ConnectionState) => {
      for (const listener of listeners) listener({ state: next });
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a chat open's watch", () => {
  test("counts the time the link was down while the open ran, and stops counting once live", () => {
    const { client, set } = fakeClient("open");
    const watch = watchOpen(client, ["browser", "gecko"], () => ({}));
    vi.advanceTimersByTime(2_000);
    set("reconnecting");
    vi.advanceTimersByTime(5_000);
    set("open");
    vi.advanceTimersByTime(1_000);
    set("reconnecting");
    vi.advanceTimersByTime(3_000);
    watch.live();
    // Down again after live: not the open's.
    vi.advanceTimersByTime(10_000);
    expect(watch.offlineMs()).toBe(8_000);
  });

  test("an open begun with the link down, still down when it is called stuck, reports the whole wait offline", async () => {
    const { client, traces } = fakeClient("reconnecting");
    watchOpen(client, ["native", "react-native"], () => ({ open_ms: 0 }));
    await vi.advanceTimersByTimeAsync(OPEN_STUCK_MS);
    expect(traces).toEqual([
      {
        marks: { open_ms: 0, waited_ms: OPEN_STUCK_MS, offline_ms: OPEN_STUCK_MS },
        gaps: [],
        supported: ["chat-open-stuck", "native", "react-native"],
      },
    ]);
  });
});
