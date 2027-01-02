/** The server's watches, kept current, with what was stopped at once: for the web and the iPhone app, no DOM. */
import type { AppClient } from "@omp-app/client";
import { asSentence, type Watch, WatchesPort, WatchesResult } from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { keepReading } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { useGone } from "../useAtPress";

const kept = lastSeen("watches", checkedBy(WatchesResult));

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** Whether the server keeps watches: one from before them has none to show. */
export const hasWatches = (client: Pick<AppClient, "hasCapability">): boolean =>
  client.hasCapability("host.watches");

export function useWatches(client: AppClient): {
  /** Null while the server has not said. */
  readonly watches: readonly Watch[] | null;
  /** Stops one and takes it off the list. */
  readonly stop: (watch: Watch) => void;
  /** Why they could not be read, or one not stopped. */
  readonly problem: string | null;
} {
  const there = hasWatches(client);
  const [said, setSaid] = useLastSeen(kept);
  const [unread, setUnread] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { gone, away } = useGone<string>();
  useEffect(() => {
    if (!there) return;
    let alive = true;
    const stop = keepReading(client, WatchesPort, () => {
      client
        .port(WatchesPort)
        .list({})
        .then(
          (read) => {
            if (!alive) return;
            setSaid(read);
            setUnread(null);
          },
          (failure: unknown) =>
            alive && setUnread(`Could not load the watches. ${asSentence(words(failure))}`),
        );
    });
    return () => {
      alive = false;
      stop();
    };
  }, [client, there, setSaid]);
  useWaitProbe(client, "settings: watches", there && said === null && unread === null, "settings");
  const watches = useMemo(
    () => said?.watches.filter(({ name }) => !gone.has(name)) ?? null,
    [said, gone],
  );
  const stop = useCallback(
    ({ name, about }: Watch): void => {
      setProblem(null);
      away(name, () => client.port(WatchesPort).stop({ name })).catch((failure: unknown) =>
        setProblem(`Could not stop “${about}”. ${asSentence(words(failure))}`),
      );
    },
    [client, away],
  );
  return { watches: there ? watches : null, stop, problem: problem ?? unread };
}
