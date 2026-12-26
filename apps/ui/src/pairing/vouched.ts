import type { AppClient } from "@omp-app/client";
import { DevicesPort } from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { lastSeen } from "../lastSeen";
import { whenLinkQuiet } from "../linkQuiet";
import { useGone } from "../useAtPress";

/** The mark of what this server checks the person's words with, as this device first saw it or took it since. */
const kept = lastSeen<string>("words-mark", (stored) =>
  typeof stored === "string" ? stored : undefined,
);

/**
 * The mark of what the server checks the person's words with, when it is another than this device knows: it was replaced
 * there, by a new set-up or by a program that wants false words of theirs to pass. Null while it is the same. `take`
 * knows the new one from then on. Asked once for each link, after everything else.
 */
export function useOtherMark(client: AppClient): readonly [other: string | null, take: () => void] {
  const [other, setOther] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let stopWait: (() => void) | undefined;
    const look = async (): Promise<void> => {
      if (!client.hasCapability("host.quotes")) return;
      const { mark } = await client.port(DevicesPort).vouched({});
      if (mark === null || !alive) return;
      const known = kept.get();
      if (known === undefined) kept.set(mark);
      setOther(known === undefined || known === mark ? null : mark);
    };
    const stop = client.onConnectionState(({ state }) => {
      if (state !== "open") return;
      stopWait?.();
      stopWait = whenLinkQuiet(client, () => void look().catch(() => undefined));
    });
    return () => {
      alive = false;
      stopWait?.();
      stop();
    };
  }, [client]);
  const take = useCallback((): void => {
    if (other !== null) kept.set(other);
    setOther(null);
  }, [other]);
  return [other, take];
}

/**
 * What is written on which devices counts as the person's own words (`DevicesVouched`), read as the list of devices
 * changes (`devices`, how many there are); null while unknown, and from a server that does not tell. `mine` says of one
 * that it is theirs, which only a device that counts can (`here`: this one does); it rejects with why the server refused.
 */
export function useVouched(
  client: AppClient,
  devices: number | undefined,
  thisDevice: string | null | undefined,
): {
  readonly counts: ((deviceId: string) => boolean) | null;
  readonly here: boolean;
  readonly mine: (deviceId: string) => Promise<unknown>;
} {
  const [counting, setCounting] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (devices === undefined || !client.hasCapability("host.quotes")) return;
    let alive = true;
    client
      .port(DevicesPort)
      .vouched({})
      .then(
        // Without a mark no device is paired, and the server's own page is the person's.
        ({ mark, devices: ids }) => alive && setCounting(mark === null ? null : ids),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, devices]);
  const { gone: said, away } = useGone<string>();
  const mine = (deviceId: string): Promise<unknown> =>
    away(deviceId, async () => {
      const { devices: ids } = await client.port(DevicesPort).vouchFor({ deviceId });
      setCounting(ids);
    });
  return {
    counts: counting === null ? null : (id) => counting.includes(id) || said.has(id),
    here: counting !== null && thisDevice != null && counting.includes(thisDevice),
    mine,
  };
}
