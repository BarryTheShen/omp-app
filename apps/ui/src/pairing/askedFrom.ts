import type { AppClient } from "@omp-app/client";
import { type AskedFrom, DevicesPort, type PairingRequest } from "@omp-app/contracts";
import { useEffect, useState } from "react";

function wordsOf({ place, machine }: AskedFrom): string {
  switch (place) {
    case "here":
      return "The request comes from the server itself, or through a tunnel there.";
    case "tailnet":
      return `The request comes from ${machine ?? "a device"} in your tailnet.`;
    case "outside":
      return "The request comes from outside your tailnet.";
    case "unknown":
      return "The origin of the request is unknown.";
  }
}

/**
 * Where each waiting request comes from, in words, as the server sees it: the name a device gives itself says nothing of
 * that. Null for a server that does not say; empty until it has, so that the line has its room from the start.
 */
export function useAskedFrom(
  client: AppClient,
  requests: readonly PairingRequest[],
): (request: PairingRequest) => string | null {
  const [known, setKnown] = useState<ReadonlyMap<string, string>>(new Map());
  const says = client.hasCapability("host.asked-from");
  const missing = says && requests.some(({ id }) => !known.has(id));
  useEffect(() => {
    if (!missing) return;
    let alive = true;
    client
      .port(DevicesPort)
      .askedFrom({})
      .then(
        ({ requests: asked }) =>
          alive && setKnown(new Map(asked.map((each) => [each.id, wordsOf(each)]))),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, missing]);
  return ({ id }) => (says ? (known.get(id) ?? "") : null);
}

/** The prompt's words for the devices that wait: with more than one, only the digits tell the person's own. */
export const askTitle = (count: number): string =>
  count > 1 ? `${count} devices want to pair` : "A device wants to pair";
export const SEVERAL_ASK =
  "Allow only the device you are pairing now, which shows the same digits. Deny the others.";
