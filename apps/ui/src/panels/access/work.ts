/** What chats ask for on the linked computers, and the jobs that run there, as the server tells it. */
import type { AppClient } from "@omp-app/client";
import {
  type AccessActivity,
  type AccessMachine,
  type AccessWork,
  DeviceAccessPort,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { afterOutage, follow } from "../../follow";
import { oneRowPerRun } from "./machines";

const NONE: AccessWork = { asks: [], jobs: [], phones: [] };

/** The open requests and running jobs; none from a server whose version knows none. `take` shows an answer at once. */
export function useAccessWork(client: AppClient | null): {
  readonly work: AccessWork;
  readonly take: (work: AccessWork) => void;
} {
  const [work, take] = useState(NONE);
  useEffect(() => {
    if (client === null) return;
    let live = true;
    const read = (): void => {
      client
        .port(DeviceAccessPort)
        .work({})
        .then((next) => {
          if (live) take(next);
        })
        // A server without agent access: nobody asks.
        .catch(() => undefined);
    };
    const stops: (() => void)[] = [];
    // What the server can do is known once it is linked, which may be after this began.
    const begin = (): void => {
      if (stops.length > 0 || !client.hasCapability("host.access-jobs")) return;
      stops.push(
        afterOutage(client, read),
        follow(client.subscribe(DeviceAccessPort, "workChanged"), take),
      );
      read();
    };
    begin();
    const unlink = client.onNewLink(begin);
    return () => {
      live = false;
      unlink();
      for (const stop of stops) stop();
    };
  }, [client]);
  return { work, take };
}

/** How many runs of a computer are asked for, for the cards of its jobs. */
const RUNS = 30;

/** The last runs on the computers where a job runs, newest first; with what `feed` heard since. */
export function useLastRuns(
  client: AppClient,
  machines: readonly Pick<AccessMachine, "id">[],
  feed: readonly AccessActivity[],
): readonly AccessActivity[] {
  const [kept, setKept] = useState<ReadonlyMap<string, readonly AccessActivity[]>>(new Map());
  const ids = machines.map(({ id }) => id).join(" ");
  useEffect(() => {
    let live = true;
    for (const machineId of ids === "" ? [] : ids.split(" "))
      client
        .port(DeviceAccessPort)
        .history({ machineId, limit: RUNS })
        .then(({ activity }) => {
          if (live) setKept((was) => new Map(was).set(machineId, activity));
        })
        // The card then shows what runs from now on.
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, ids]);
  return oneRowPerRun([...feed, ...[...kept.values()].flat()]);
}
