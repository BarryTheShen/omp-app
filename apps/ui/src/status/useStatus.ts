import type { AppClient } from "@omp-app/client";
import type { StatusScope } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { followStatusSection, type StatusKeep, type StatusView } from "./feed";

/**
 * One section of a scope's status for a panel (web or phone): its value (the kept copy until the server's comes),
 * whether the server's came (`live`), and whether the server has a status hub (`hub`: false on an older server, whose
 * panel reads as before; true while the server's welcome has not come, so nothing is read the old way meanwhile).
 * `scope` null holds nothing (no chat yet).
 */
export function useStatusSection<T>(
  client: AppClient,
  scope: StatusScope | null,
  name: string,
  keep?: StatusKeep,
): StatusView<T> {
  const [state, setState] = useState<StatusView<T>>(() => ({
    // The kept copy from the first frame: read in the effect below, the panel said "Reading…" for one frame first.
    value: scope === null ? undefined : (keep?.load(scope)?.[name] as T | undefined),
    live: false,
    hub: client.hasCapability("host.status") || client.connectionState !== "open",
  }));
  useEffect(() => {
    if (scope === null) return;
    return followStatusSection<T>(client, scope, name, keep, setState);
  }, [client, scope, name, keep]);
  return state;
}
