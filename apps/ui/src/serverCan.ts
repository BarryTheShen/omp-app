import type { AppClient } from "@omp-app/client";
import { CapabilityKey, HarnessInfo } from "@omp-app/contracts";
import { checkedBy, lastSeen } from "./lastSeen";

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

/** The harnesses it named then (`AppClient.harnesses`), for a chat shown before the link is up. */
const named = lastSeen<readonly HarnessInfo[]>("server-harnesses", checkedBy(HarnessInfo.array()));

export const keptHarnesses = (): readonly HarnessInfo[] | undefined => named.get();

/** Keeps what the server says at each welcome of `client`'s link. */
export function keepServerCan(client: AppClient): void {
  client.onConnectionState(({ state }) => {
    if (state !== "open") return;
    kept.set(client.capabilityKeys);
    named.set(client.harnesses);
  });
}

/**
 * Asks with the words this server knows (`words`). What it can do may only be what the app kept, and the server went back
 * to an older release since, which refuses a word it does not know: asked once more by what its welcome says.
 */
export async function asItCan<Words, Answer>(
  words: () => Words,
  ask: (words: Words) => Promise<Answer>,
): Promise<Answer> {
  const first = words();
  try {
    return await ask(first);
  } catch (failure) {
    const now = words();
    if (JSON.stringify(now) === JSON.stringify(first)) throw failure;
    return ask(now);
  }
}
