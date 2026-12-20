import type { AppClient } from "@omp-app/client";
import type { StatusScope } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { holdStatus, type StatusKeep } from "./feed";

/**
 * One section of a scope's status for a panel (web or phone): its value (the kept copy until the server's comes),
 * whether the server's came (`live`), and whether the server has a status hub at all (`hub`: false on an older server,
 * whose panel reads as before). `scope` null holds nothing (no chat yet).
 */
export function useStatusSection<T>(
  client: AppClient,
  scope: StatusScope | null,
  name: string,
  keep?: StatusKeep,
): { readonly value: T | undefined; readonly live: boolean; readonly hub: boolean } {
  const [state, setState] = useState<{ value: T | undefined; live: boolean; hub: boolean }>({
    value: undefined,
    live: false,
    hub: client.hasCapability("host.status"),
  });
  useEffect(() => {
    if (scope === null) return;
    const held = holdStatus(client, scope, keep);
    if (held === null) {
      setState({ value: undefined, live: false, hub: false });
      return;
    }
    const show = (): void =>
      setState({ value: held.feed.section<T>(name), live: held.feed.live, hub: true });
    show();
    const stop = held.feed.onChange(show);
    return () => {
      stop();
      held.release();
    };
  }, [client, scope, name, keep]);
  return state;
}
