/**
 * How large the pictures that text shows are, before they are loaded: each has its own room from the start, and the text
 * around it stays where it is as it comes. Those drawn together are asked about in one call. The phone's text too.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  MAX_SIZED_PICTURES,
  type PictureSize,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";

interface Call {
  readonly paths: Set<WorkspaceRelativePath>;
  readonly answer: Promise<void>;
}
/** What a server told, by folder and path, and the call about to be made for each folder. */
interface Told {
  readonly sizes: Map<string, PictureSize>;
  readonly next: Map<FolderPath, Call>;
}
const servers = new WeakMap<AppClient, Told>();

function toldBy(client: AppClient): Told {
  let told = servers.get(client);
  if (told === undefined) {
    told = { sizes: new Map(), next: new Map() };
    servers.set(client, told);
  }
  return told;
}

const keyOf = (folder: FolderPath, path: WorkspaceRelativePath): string => `${folder}\0${path}`;

/** The size the server told of a picture since the app was opened. */
export const sizeTold = (
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
): PictureSize | null => toldBy(client).sizes.get(keyOf(folder, path)) ?? null;

/** Asks the server how large a picture is; null when it cannot tell, or cannot be asked. */
export async function askSize(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<PictureSize | null> {
  const known = sizeTold(client, folder, path);
  if (known !== null || !client.hasCapability("host.picture-sizes")) return known;
  const { sizes, next } = toldBy(client);
  let call = next.get(folder);
  if (call === undefined || call.paths.size >= MAX_SIZED_PICTURES) {
    const paths = new Set<WorkspaceRelativePath>();
    // Once all that are drawn with this one have asked.
    const answer = Promise.resolve().then(async () => {
      if (next.get(folder)?.paths === paths) next.delete(folder);
      const asked = [...paths];
      const told = await client.port(WorkspaceFilesPort).pictureSizes({ folder, paths: asked });
      for (const [index, size] of told.sizes.entries()) {
        const at = asked[index];
        if (at !== undefined && size !== null) sizes.set(keyOf(folder, at), size);
      }
    });
    call = { paths, answer };
    next.set(folder, call);
  }
  call.paths.add(path);
  // One that could not be asked about has its room as it comes.
  await call.answer.catch(() => undefined);
  return sizeTold(client, folder, path);
}
