import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  AppServerInfo,
  asSentence,
  OmpUpdates,
  type SetOmpUpdatesArgs,
} from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { OMP } from "../ompName";

/** While an Update now waits or runs, the job's word is read again this often. */
const FOLLOW_MS = 10_000;

const keptServer = lastSeen("server-info", checkedBy(AppServerInfo));
const keptUpdates = lastSeen("omp-updates", checkedBy(OmpUpdates));

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export interface OmpHere {
  /** The omp the chats run on; null where the server found none, undefined until known. */
  readonly version: string | null | undefined;
  readonly updates: OmpUpdates | null;
  readonly saving: boolean;
  /** An Update now that waits for the job, or the job at work. */
  readonly following: boolean;
  readonly problem: string | null;
  readonly save: (change: SetOmpUpdatesArgs, failed: string) => Promise<void>;
  /** Looks for a newer omp now and tests it; it installs at the install hour. */
  readonly request: () => Promise<void>;
}

/** omp's release and its updates, as the web's and the iPhone's page About and updates show them. */
export function useOmpUpdates(client: AppClient): OmpHere {
  const [info, setInfo] = useLastSeen(keptServer);
  const [updates, setUpdates] = useLastSeen(keptUpdates);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const app = client.port(AppPort);
    app.serverInfo({}).then(
      (next) => alive && setInfo(next),
      () => undefined,
    );
    app.ompUpdates({}).then(
      (next) => alive && setUpdates(next),
      (failure: unknown) =>
        alive &&
        setProblem(
          `Could not load the result of the last ${OMP} update. ${asSentence(words(failure))}`,
        ),
    );
    return () => {
      alive = false;
    };
  }, [client, setInfo, setUpdates]);
  const following =
    updates !== null && (updates.request !== null || updates.job?.running !== undefined);
  useEffect(() => {
    if (!following) return;
    let alive = true;
    const timer = setInterval(() => {
      client
        .port(AppPort)
        .ompUpdates({})
        .then(
          (next) => alive && setUpdates(next),
          () => undefined,
        );
    }, FOLLOW_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [client, following, setUpdates]);

  const send = useCallback(
    (asked: Promise<OmpUpdates>, failed: string): Promise<void> => {
      setSaving(true);
      setProblem(null);
      return asked
        .then(setUpdates, (failure: unknown) =>
          setProblem(`${failed}. ${asSentence(words(failure))}`),
        )
        .finally(() => setSaving(false));
    },
    [setUpdates],
  );
  return {
    version: info === null ? undefined : (info.omp?.version ?? null),
    updates,
    saving,
    following,
    problem,
    save: (change, failed) => send(client.port(AppPort).setOmpUpdates(change), failed),
    request: () => send(client.port(AppPort).requestOmpUpdate({}), "Could not request the update"),
  };
}
