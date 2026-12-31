/**
 * What a part of Settings → App reads from the server: as this phone read it last at once as its page opens, also after
 * a launch, then as the server has it. A page of its own for each part would else wait for the line each time. The
 * answer to a switch is kept also when its page was left before it came: the page opened again with the switch as it was.
 */
import type { AppClient } from "@omp-app/client";
import { type Dispatch, type SetStateAction, useCallback, useState } from "react";
import { ownLastSeen } from "../../../../ui/src/lastSeen";
import { useWaitProbe } from "../../../../ui/src/perf/waits";

export function useKept<T>(name: string): [T | null, Dispatch<SetStateAction<T | null>>] {
  const [last] = useState(() => ownLastSeen<T>(`settings.${name}`));
  const [value, setValue] = useState<T | null>(() => last.get() ?? null);
  const set = useCallback(
    (next: SetStateAction<T | null>): void => {
      const now = next instanceof Function ? next(last.get() ?? null) : next;
      if (now !== null) last.set(now);
      setValue(now);
    },
    [last],
  );
  return [value, set];
}

/** While a part has nothing to show yet: how long that takes is timed. */
export const useReading = (client: AppClient, name: string, reading: boolean): void =>
  useWaitProbe(client, name, reading, "settings");
