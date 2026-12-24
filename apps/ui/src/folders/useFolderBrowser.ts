import type { AppClient } from "@omp-app/client";
import { type FolderPath, WorkspaceFilesPort } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { useWaitProbe } from "../perf/waits";
import { above, fitting, folderNames, inside, opened, readTyped, wayTo } from "./browse";
import type { TypedFolder } from "./folder";

/** The most folders shown of one: more are found by typing part of a name. */
const SHOWN = 200;

export interface FolderBrowser {
  readonly typed: string;
  readonly type: (text: string) => void;
  /** The way to the folder whose folders are listed, which is its last. */
  readonly way: ReturnType<typeof wayTo>;
  /** The folder it is in; null at the top. */
  readonly up: FolderPath | null;
  /** The folders in it that fit what is typed; null until they are read. */
  readonly folders: readonly { readonly name: string; readonly folder: FolderPath }[] | null;
  /** How many more there are than `folders` has. */
  readonly more: number;
  /** Why they could not be read. */
  readonly problem: string | null;
  readonly go: (folder: FolderPath) => void;
  readonly target: TypedFolder;
}

/** Walks the folders of the server's computer to the one to open, from `start`; its lists stay for the way back. */
export function useFolderBrowser(
  client: AppClient,
  start: FolderPath,
  home: FolderPath | null,
): FolderBrowser {
  const [at, setAt] = useState(start);
  const [typed, setTyped] = useState("");
  const [read, setRead] = useState<ReadonlyMap<FolderPath, readonly string[] | Error>>(new Map());
  const { folder, part } = readTyped(typed, at, home);
  useEffect(() => {
    let active = true;
    const keep = (said: readonly string[] | Error): void => {
      if (active) setRead((all) => new Map(all).set(folder, said));
    };
    client
      .port(WorkspaceFilesPort)
      .list({ folder, showIgnored: false })
      .then(
        ({ entries }) => keep(folderNames(entries)),
        (failure: unknown) => keep(failure instanceof Error ? failure : new Error(String(failure))),
      );
    return () => {
      active = false;
    };
  }, [client, folder]);
  const said = read.get(folder);
  useWaitProbe(client, "folders: those in one", said === undefined, "files");
  const names = said === undefined || said instanceof Error ? [] : said;
  const fit = fitting(names, part);
  return {
    typed,
    type: setTyped,
    way: wayTo(folder, home),
    up: above(folder),
    folders:
      said === undefined
        ? null
        : fit.slice(0, SHOWN).map((name) => ({ name, folder: inside(folder, name) })),
    more: Math.max(0, fit.length - SHOWN),
    problem: said instanceof Error ? said.message : null,
    go: (next) => {
      setAt(next);
      setTyped("");
    },
    target: opened(typed, at, home, names),
  };
}
