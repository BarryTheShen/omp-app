import type { AppClient } from "@omp-app/client";
import { CapabilityKey } from "@omp-app/contracts";
import { lastSeen } from "./lastSeen";

/**
 * What the server said it can do at its last welcome, kept on this device: the next start shows what the app kept
 * before its link is up, and asks for the rest the way this server takes it (`knownCapabilities`). A key this build does
 * not know is left out.
 */
const kept = lastSeen<readonly CapabilityKey[]>("server-can", (stored) =>
  Array.isArray(stored)
    ? stored.flatMap((each) => {
        const key = CapabilityKey.safeParse(each);
        return key.success ? [key.data] : [];
      })
    : undefined,
);

export const keptServerCan = (): readonly CapabilityKey[] | undefined => kept.get();

/** Keeps what the server says at each welcome of `client`'s link. */
export function keepServerCan(client: AppClient): void {
  client.onConnectionState(({ state }) => {
    if (state === "open") kept.set(client.capabilityKeys);
  });
}
