/** The messages to all that were sent, kept current while they show, with what was pressed in them at once: no DOM. */
import type { AppClient } from "@omp-app/client";
import {
  type Broadcast,
  type BroadcastId,
  BroadcastsPort,
  BroadcastsResult,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepReading } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { usePresses } from "../useAtPress";
import { sendLeftToAll, sendToAll } from "./leftToAll";
import { onItsWayToAll, stillOnItsWay, type ToAllTyped } from "./toAll";

/** Whether the server sends messages to all; one from before them has nothing of it. */
export const hasToAll = (client: Pick<AppClient, "hasCapability">): boolean =>
  client.hasCapability("host.broadcasts");

const kept = lastSeen<BroadcastsResult>("broadcasts", checkedBy(BroadcastsResult));

const byTime = (all: readonly Broadcast[]): readonly Broadcast[] =>
  [...all].sort((a, b) => b.at - a.at);

/** Sends what a reload or an ended app left on its way; `onBack` gets the words of one that did not go (`leftToAll`). */
export function useLeftToAll(
  client: AppClient,
  onBack: (typed: ToAllTyped, why: string) => void,
): void {
  const back = useRef(onBack);
  back.current = onBack;
  const has = hasToAll(client);
  useEffect(() => {
    if (has) sendLeftToAll(client, (typed, why) => back.current(typed, why));
  }, [client, has]);
}

export function useToAll(client: AppClient): {
  /** The newest first, one on its way among them; null until they were read once. */
  readonly sent: readonly Broadcast[] | null;
  /** Those the server has not answered for. */
  readonly onItsWay: ReadonlySet<BroadcastId>;
  readonly problem: string | null;
  /** Sends one, in the list from the press on; rejects with the server's reason. */
  readonly send: (typed: ToAllTyped) => Promise<void>;
  readonly takeBack: (id: BroadcastId) => Promise<void>;
} {
  const [result, setResult] = useLastSeen(kept);
  const [problem, setProblem] = useState<string | null>(null);
  /** What the list is once a change pressed here is answered; a reading that began before it is older. */
  const changes = useRef(0);
  useEffect(() => {
    let alive = true;
    let reading = false;
    let again = false;
    // Every chat that reads one is a change: they come many at a time.
    const read = async (): Promise<void> => {
      again = true;
      if (reading) return;
      reading = true;
      while (again && alive) {
        again = false;
        const since = changes.current;
        try {
          const now = await client.port(BroadcastsPort).list({});
          if (since !== changes.current) again = true;
          else if (alive) {
            setResult(now);
            setProblem(null);
          }
        } catch (failure) {
          if (alive) setProblem(failure instanceof Error ? failure.message : String(failure));
        }
      }
      reading = false;
    };
    const stop = keepReading(client, BroadcastsPort, () => void read());
    return () => {
      alive = false;
      stop();
    };
  }, [client, setResult]);
  useWaitProbe(client, "message to all: sent ones", result === null && problem === null, "agent");

  const take = useCallback(
    (one: Broadcast): void => {
      changes.current += 1;
      const others = (kept.get()?.broadcasts ?? []).filter(({ id }) => id !== one.id);
      setResult({ broadcasts: [...byTime([one, ...others])] });
    },
    [setResult],
  );

  const [sends, sending] = usePresses<string, Broadcast>();
  const send = useCallback(
    (typed: ToAllTyped): Promise<void> => {
      const shown = onItsWayToAll(typed, Date.now());
      return sends.press(typed.call, shown, async () => take(await sendToAll(client, typed)));
    },
    [client, sends, take],
  );

  const [takes, taking] = usePresses<BroadcastId, number>();
  const takeBack = useCallback(
    (id: BroadcastId): Promise<void> =>
      takes.press(id, Date.now(), async () => {
        take(await client.port(BroadcastsPort).takeBack({ id }));
      }),
    [client, takes, take],
  );

  const waiting = useMemo(
    () =>
      stillOnItsWay(
        sending.map(({ as }) => as),
        result?.broadcasts ?? [],
      ),
    [sending, result],
  );
  const sent = useMemo(() => {
    if (result === null && waiting.length === 0) return null;
    const all = [...waiting, ...(result?.broadcasts ?? [])];
    return byTime(
      all.map((one) => {
        const at = taking.find(({ on }) => on === one.id)?.as;
        return at === undefined || one.takenBackAt !== null ? one : { ...one, takenBackAt: at };
      }),
    );
  }, [result, waiting, taking]);
  const onItsWay = useMemo(() => new Set(waiting.map(({ id }) => id)), [waiting]);
  return { sent, onItsWay, problem, send, takeBack };
}
