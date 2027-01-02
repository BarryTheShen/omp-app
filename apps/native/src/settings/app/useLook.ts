/** The look every device shares, as Settings → App → Look shows and changes it. */
import type { AppClient } from "@omp-app/client";
import { type AppLook, AppLookStore, type AppLookValues, asSentence } from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { afterOutage, follow } from "../../../../ui/src/follow";
import { usePresses } from "../../../../ui/src/useAtPress";
import { sayFailure } from "../../panelReads";
import { useKept } from "./useKept";

export function useLook(client: AppClient): {
  /** With what was picked and is still on its way; null until the server's is known. */
  readonly look: AppLookValues | null;
  readonly problem: string | null;
  readonly setProblem: (problem: string | null) => void;
  readonly change: (patch: Partial<AppLookValues>) => Promise<void>;
} {
  const [saved, setSaved] = useKept<AppLook>("look");
  const [problem, setProblem] = useState<string | null>(null);
  // One after the other: each names the revision the one before left.
  const [picked, picks] = usePresses<"look", Partial<AppLookValues>>({ oneLane: true });
  /** As the server has it by now, for a change whose turn comes later than its tap. */
  const now = useRef(saved);
  const heard = useCallback(
    (look: AppLook): void => {
      now.current = look;
      setSaved(look);
    },
    [setSaved],
  );
  useEffect(() => {
    const read = (): void =>
      void client
        .port(AppLookStore)
        .read({})
        .then(heard, (failure: unknown) => setProblem(sayFailure(failure)));
    read();
    const stops = [
      follow(client.subscribe(AppLookStore, "changed"), heard),
      afterOutage(client, read),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [client, heard]);

  /** Writes the look with `patch`, on what another device left when it changed it meanwhile. */
  const change = async (patch: Partial<AppLookValues>): Promise<void> => {
    const port = client.port(AppLookStore);
    const write = (from: AppLook): Promise<AppLook> =>
      port.set({ look: { ...from.look, ...patch }, expectedRevision: from.revision });
    try {
      await picked.press("look", patch, async () =>
        heard(
          await write(now.current ?? (await port.read({}))).catch(async () =>
            write(await port.read({})),
          ),
        ),
      );
    } catch (failure) {
      setProblem(`Could not change the appearance. ${asSentence(sayFailure(failure))}`);
    }
  };

  const look: AppLookValues | null =
    saved === null ? null : Object.assign({}, saved.look, ...picks.map(({ as }) => as));
  return { look, problem, setProblem, change };
}
