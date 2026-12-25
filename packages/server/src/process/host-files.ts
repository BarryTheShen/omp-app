/**
 * The files of the chat hosts in their server's folder (`hosts-folder.ts`), by the host's id: its socket and what it
 * printed. A host behind an agent's wall (`agents/wall/`) has a folder of its own for its socket, the only one of them it
 * sees, and beside it, where it cannot reach, what its wall holds.
 */
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { refusedBeside } from "../agents/wall/spec";

export interface HostFiles {
  readonly id: string;
  readonly socket: string;
  readonly log: string;
  /** A walled host's own folder, and the file that says what its wall holds. */
  readonly walled: { readonly folder: string; readonly file: string } | null;
}

const SOCKET_END = ".sock";
const WALLED_END = ".d";
/** A walled host's socket in its own folder. */
const HOST_SOCKET = "host.sock";

export function hostFiles(hostsDir: string, id: string, walled: boolean): HostFiles {
  const name = join(hostsDir, id);
  if (!walled)
    return {
      id,
      socket: `${name}${SOCKET_END}`,
      log: `${name}${SOCKET_END}.log`,
      walled: null,
    };
  const folder = `${name}${WALLED_END}`;
  return {
    id,
    socket: join(folder, HOST_SOCKET),
    log: `${name}.log`,
    walled: { folder, file: `${name}.wall` },
  };
}

/** The hosts with files in this folder, running or not. */
export async function hostsIn(hostsDir: string): Promise<readonly HostFiles[]> {
  const names = await readdir(hostsDir).catch(() => []);
  return names.flatMap((name) => {
    for (const end of [SOCKET_END, WALLED_END])
      if (name.endsWith(end))
        return [hostFiles(hostsDir, name.slice(0, -end.length), end === WALLED_END)];
    return [];
  });
}

/** Removes a host's files, once it is gone. */
export async function removeHostFiles({ socket, log, walled }: HostFiles): Promise<void> {
  const own = walled === null ? [socket] : [walled.folder, walled.file, refusedBeside(walled.file)];
  await Promise.all([log, ...own].map((path) => rm(path, { force: true, recursive: true })));
}
