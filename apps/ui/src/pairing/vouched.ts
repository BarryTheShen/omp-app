import type { AppClient } from "@omp-app/client";
import { DevicesPort, type PairedDevice } from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { lastSeen } from "../lastSeen";
import { whenLinkQuiet } from "../linkQuiet";
import { useGone } from "../useAtPress";

/** What stands on a device whose words do not count: on one that counts, which can say it is theirs, and elsewhere. */
export const NOT_COUNTED = {
  here: "What is written on it does not count as your word yet: it was let in by a command on the app's computer.",
  elsewhere:
    "What is written on it does not count as your word yet. Say that it is yours on a device that counts.",
} as const;

/** Said while what the server checks the person's words with is another than this device knows (`useOtherMark`). */
export const WORDS_MARK_CHANGED =
  "What tells your own words from others' was replaced on the app's computer. If you did not set the app up anew there, a program did: quotes of you may be false.";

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
 * changes (`devices`, how many there are).
 */
export function useVouched(
  client: AppClient,
  devices: number | undefined,
  thisDevice: string | null | undefined,
): {
  /** Whether what is written on this one counts; true also while it is not known, and from a server that does not tell. */
  readonly counts: (device: Pick<PairedDevice, "id" | "kind">) => boolean;
  /**
   * Says of a device that it is the person's, and rejects with why the server refused; undefined where this device does
   * not count itself: only one that does can.
   */
  readonly mine: ((deviceId: string) => Promise<unknown>) | undefined;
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
  const here = counting !== null && thisDevice != null && counting.includes(thisDevice);
  return {
    counts: ({ id, kind }) =>
      kind === "browser-relay" || counting === null || counting.includes(id) || said.has(id),
    mine: here ? mine : undefined,
  };
}
