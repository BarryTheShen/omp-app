import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  type HostMetadata,
  HostMetadataPort,
} from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { afterOutage } from "../follow";
import { homeOf, storedFolder, storeFolder } from "./folder";

/** The folder the app shows, and what goes with it. */
export interface FolderChoice {
  /** The folder whose chats the sidebar lists, and where New chat starts one. */
  readonly folder: FolderPath;
  /** The home folder on the server's computer, for `~`; null until it is known, or when it cannot be told. */
  readonly home: FolderPath | null;
  /** Why the folder chosen before is not the one shown; null otherwise. */
  readonly notice: string | null;
  readonly choose: (folder: FolderPath) => void;
}

/**
 * What the server says of `folder`; `gone` when it cannot open it. A read whose link went down under it is made again on
 * the next one: a drop just after the start took the folder the person chose for one that could not be opened, and the
 * app went back to the launch folder. Returns the stop.
 */
function readFolder(
  client: AppClient,
  folder: FolderPath,
  read: (shown: HostMetadata) => void,
  gone: () => void = () => undefined,
): () => void {
  let active = true;
  let answered = false;
  const ask = (): void => {
    if (answered) return;
    client
      .port(HostMetadataPort)
      .read({ folder })
      .then(
        (shown) => {
          answered = true;
          if (active) read(shown);
        },
        (failure: unknown) => {
          if (failure instanceof AppFailure && failure.appError.retryable) return;
          answered = true;
          if (active) gone();
        },
      );
  };
  ask();
  const stopOutages = afterOutage(client, ask);
  return () => {
    active = false;
    stopOutages();
  };
}

/**
 * The folder chosen last in this browser (a launch link's folder counts as a choice), else the server's launch folder.
 * A chosen folder that can no longer be opened gives way to the launch folder, and a notice says so.
 */
export function useFolder(client: AppClient, launchFolder: FolderPath): FolderChoice {
  const [folder, setFolder] = useState<FolderPath>(() => storedFolder() ?? launchFolder);
  const [home, setHome] = useState<FolderPath | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(
    () =>
      readFolder(client, launchFolder, (shown) => {
        setHome(homeOf(launchFolder, shown.displayPath));
      }),
    [client, launchFolder],
  );

  useEffect(() => {
    if (folder === launchFolder) return;
    return readFolder(
      client,
      folder,
      () => undefined,
      () => {
        storeFolder(null);
        setFolder(launchFolder);
        setNotice(
          `The folder chosen before, ${folder}, could not be opened. This is ${launchFolder}.`,
        );
      },
    );
  }, [client, folder, launchFolder]);

  const choose = useCallback((next: FolderPath) => {
    storeFolder(next);
    setNotice(null);
    setFolder(next);
  }, []);

  return { folder, home, notice, choose };
}
