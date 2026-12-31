import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type SpeechSettings,
  type SpeechSettingsRead,
  SpeechToTextPort,
} from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import { usePresses } from "../useAtPress";
import { type Draft, draftOf, inputOf } from "./serverDrafts";

type Settings = SpeechSettingsRead["settings"];

/**
 * Voice input's settings with what was changed here over them, and the way to change them. Changes go one after
 * another: each is the whole settings on a revision, and two made quickly refused each other. `servers` are the edited
 * ones, with a key typed in.
 */
export function useVoiceSave(
  client: AppClient,
  read: SpeechSettingsRead | null,
): {
  readonly settings: Settings | null;
  /** Rejects when the server did not take it. */
  readonly save: (change: Partial<SpeechSettings>, servers?: readonly Draft[]) => Promise<void>;
} {
  const [pressed, presses] = usePresses<"voice", Partial<Settings>>({ oneLane: true });
  /** As the server has them by now, for a change whose turn comes later than its press. */
  const now = useRef(read);
  useEffect(() => {
    if (read !== null) now.current = read;
  }, [read]);
  const save = async (
    change: Partial<SpeechSettings>,
    servers?: readonly Draft[],
  ): Promise<void> => {
    const port = client.port(SpeechToTextPort);
    const write = ({ settings, revision }: SpeechSettingsRead): Promise<SpeechSettingsRead> =>
      port.setSettings({
        settings: {
          enabled: change.enabled ?? settings.enabled,
          language: change.language ?? settings.language,
          context: change.context ?? settings.context,
          keepDays: change.keepDays ?? settings.keepDays,
          servers: (servers ?? settings.servers.map(draftOf)).map(inputOf),
        },
        expectedRevision: revision,
      });
    const shown = {
      ...change,
      ...(servers === undefined
        ? {}
        : {
            servers: servers.map(({ key, removeKey, ...server }) => ({
              ...server,
              hasKey: key !== "" || (server.hasKey && !removeKey),
            })),
          }),
    };
    await pressed.press("voice", shown, async () => {
      try {
        now.current = await write(now.current ?? (await port.settings({})));
      } catch (failure) {
        // Another device came first: this change applies to what it left.
        if (!(failure instanceof AppFailure) || failure.appError.code !== "conflict") throw failure;
        now.current = await write(await port.settings({}));
      }
    });
  };
  return {
    settings:
      read === null ? null : Object.assign({}, read.settings, ...presses.map(({ as }) => as)),
    save,
  };
}
