import type { AppClient } from "@omp-app/client";
import { type AccessActivity, type AccessMachine, DeviceAccessPort } from "@omp-app/contracts";
import { useState } from "react";
import { checkedBy, lastSeen } from "../../lastSeen";

/** The computers as this device saw them last: they show at once, and the server's answer replaces them. */
export const keptMachines = lastSeen<{ readonly machines: readonly AccessMachine[] }>(
  "access",
  checkedBy(DeviceAccessPort.methods.list.result),
);

/**
 * One row per run: the machine sends a record when a command starts and the same record (same `seq`) when it ends, and
 * the history keeps both. The finished one is shown, in the place of the first.
 */
export function oneRowPerRun(activity: readonly AccessActivity[]): AccessActivity[] {
  const rows = new Map<string, AccessActivity>();
  for (const each of activity) {
    const key = `${each.record.machineId}-${each.record.seq}`;
    const kept = rows.get(key);
    if (kept === undefined || (kept.record.endedAt === null && each.record.endedAt !== null))
      rows.set(key, each);
  }
  return [...rows.values()];
}

/** The computer whose row is open, and what ran on it. */
export function useWhatRan(
  client: AppClient,
  /** Why it could not be read. */
  onFailure: (failure: unknown) => void,
): {
  readonly open: string | null;
  /** Null until it is read: that nothing ran is said only once the server has said so. */
  readonly history: readonly AccessActivity[] | null;
  readonly toggle: (machineId: string) => void;
} {
  const [shown, setShown] = useState<{
    readonly open: string | null;
    readonly history: readonly AccessActivity[] | null;
  }>({ open: null, history: null });
  const toggle = (machineId: string): void => {
    if (shown.open === machineId) {
      setShown({ open: null, history: null });
      return;
    }
    setShown({ open: machineId, history: null });
    client
      .port(DeviceAccessPort)
      .history({ machineId, limit: 100 })
      .then(
        ({ activity }) =>
          // Another computer's may be open by now.
          setShown((now) =>
            now.open === machineId ? { ...now, history: oneRowPerRun(activity) } : now,
          ),
        (failure: unknown) => {
          // Left open, the row said "Reading…" for good beside why it was not read; folded, the next press tries again.
          setShown((now) => (now.open === machineId ? { open: null, history: null } : now));
          onFailure(failure);
        },
      );
  };
  return { ...shown, toggle };
}
