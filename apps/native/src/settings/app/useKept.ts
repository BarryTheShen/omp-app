/**
 * What a part of Settings → App reads from the server: as this phone read it last at once as its page opens, also after
 * a launch, then as the server has it. A page of its own for each part would else wait for the line each time.
 */
import type { AppClient } from "@omp-app/client";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import { ownLastSeen } from "../../../../ui/src/lastSeen";
import { useWaitProbe } from "../../../../ui/src/perf/waits";

export function useKept<T>(name: string): [T | null, Dispatch<SetStateAction<T | null>>] {
  const [last] = useState(() => ownLastSeen<T>(`settings.${name}`));
  const [value, setValue] = useState<T | null>(() => last.get() ?? null);
  useEffect(() => {
    if (value !== null) last.set(value);
  }, [last, value]);
  return [value, setValue];
}

/** While a part has nothing to show yet: how long that takes is timed. */
export const useReading = (client: AppClient, name: string, reading: boolean): void =>
  useWaitProbe(client, name, reading, "settings");
