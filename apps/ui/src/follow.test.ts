import type { AppClient, OutageReport } from "@omp-app/client";
import { TasksPort } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { keepReading } from "./follow";

test("a list is read at once, at each change, and after an outage, whose changes a new server does not tell", async () => {
  let changed: () => void = () => undefined;
  const outages = new Set<(report: OutageReport) => void>();
  const client = {
    subscribe: async () => ({
      onEvent: (listener: () => void) => {
        changed = listener;
        return () => undefined;
      },
      unsubscribe: async () => undefined,
    }),
    onOutage: (listener: (report: OutageReport) => void) => {
      outages.add(listener);
      return () => outages.delete(listener);
    },
    callsWaiting: 0,
    quietMs: () => 0,
  } as unknown as AppClient;
  let reads = 0;
  const stop = keepReading(client, TasksPort, () => (reads += 1));
  await Promise.resolve();
  expect(reads).toBe(1);
  changed();
  for (const heard of outages) heard({} as OutageReport);
  await Promise.resolve();
  await Promise.resolve();
  expect(reads).toBe(3);
  stop();
  expect(outages.size).toBe(0);
});
