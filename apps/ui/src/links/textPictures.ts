/**
 * The pictures of chats' folders that text names by their path (`TextPicture`). One longer than what comes with the
 * answer about its file is downloaded by the server's link: on a connection of its own, so what the person asks for
 * meanwhile does not wait behind it, and one after the other. Each stays in the browser's own store with its size: seen
 * once, it shows at once the next time, in a box of the right height, and is only asked about whether it is still the
 * same. The phone's: `apps/native/src/pictures.ts`.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { lastSeen } from "../lastSeen";
import { drawable, isHeic } from "../panels/files/heic";
import { bytesOf, openedFiles } from "../panels/files/openedFiles";

/** The pictures' own store, beside those of the service worker, which leaves it alone (`public/sw.js`). */
const STORE = "omp-app-pictures-v1";
/** The pictures kept; the ones loaded longest ago go first. */
const KEPT = 200;
/** The pictures this page has ready to draw. */
const READY = 40;
/** A longer one opens with a click only. */
const MOST_BYTES = 16 * 1024 * 1024;
/** One that comes back into view within this time is not asked about again. */
const ASK_AGAIN_MS = 60_000;

/** A picture's size in its own pixels. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

interface Kept extends PictureSize {
  /** The file as it was then: another version of it is another picture. */
  readonly stat: WorkspaceStatResult;
}

const list = lastSeen<readonly (readonly [key: string, picture: Kept])[]>(
  "text-pictures",
  (kept) => (Array.isArray(kept) ? kept : undefined),
);
const keptOf = (key: string): Kept | undefined => list.get()?.find(([each]) => each === key)?.[1];
/** Where the store has it. */
const placeOf = (key: string): string | undefined => {
  const stat = keptOf(key)?.stat;
  return stat && addressOf(key, stat);
};

/** The pictures ready to draw, as addresses in this page, by where the store has them. */
const ready = new Map<string, string>();
/** Those this browser cannot draw (a file that is no picture), by the same: loaded once, not at each look. */
const undrawable = new Set<string>();
/** When each was last known to be the folder's own version. */
const known = new Map<string, number>();
/** Those on their way, so that one named twice comes once. */
const coming = new Map<string, Promise<string>>();
let line: Promise<unknown> = Promise.resolve();

const keyOf = (folder: FolderPath, path: WorkspaceRelativePath): string => `${folder}\0${path}`;
const addressOf = (key: string, { hash, modifiedMs, size }: WorkspaceStatResult): string =>
  `/pictures/${encodeURIComponent(key)}?${hash ?? `${modifiedMs}-${size}`}`;

/** The browser's store; null where it has none (a page that is not on https) or refuses it: then the page keeps them. */
const store = async (): Promise<Cache | null> => {
  try {
    return await caches.open(STORE);
  } catch {
    return null;
  }
};

function makeReady(address: string, picture: Blob): string {
  const src = URL.createObjectURL(picture);
  ready.set(address, src);
  for (const [oldest, gone] of ready) {
    if (ready.size <= READY) break;
    ready.delete(oldest);
    URL.revokeObjectURL(gone);
  }
  return src;
}

async function keep(key: string, picture: Kept, bytes: Blob): Promise<void> {
  const all = list.get() ?? [];
  const now = [[key, picture] as const, ...all.filter(([each]) => each !== key)].slice(0, KEPT);
  list.set(now);
  const places = now.map(([each, { stat }]) => addressOf(each, stat));
  try {
    const kept = await store();
    for (const [each, { stat }] of all)
      if (!places.includes(addressOf(each, stat))) await kept?.delete(addressOf(each, stat));
    await kept?.put(addressOf(key, picture.stat), new Response(bytes));
  } catch {
    // The store is full: this page has it.
  }
}

/** The size of the picture shown there last. */
export const sizeOf = (folder: FolderPath, path: WorkspaceRelativePath): PictureSize | null =>
  keptOf(keyOf(folder, path)) ?? null;

/** The picture as it was shown last, when this page still has it. */
export const pictureReady = (folder: FolderPath, path: WorkspaceRelativePath): string | null =>
  ready.get(placeOf(keyOf(folder, path)) ?? "") ?? null;

/** The picture as it was shown last, from the browser's store; null when it is not there. */
export async function pictureKept(
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<string | null> {
  const address = placeOf(keyOf(folder, path));
  if (address === undefined) return null;
  const answer = ready.has(address) ? undefined : await (await store())?.match(address);
  const picture = await answer?.blob();
  return ready.get(address) ?? (picture === undefined ? null : makeReady(address, picture));
}

/** The picture's file as it was shown last, for the viewer a click on it opens; null where only what was made of it is. */
export async function pictureFile(
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<{ readonly stat: WorkspaceStatResult; readonly whole: Uint8Array } | null> {
  const stat = keptOf(keyOf(folder, path))?.stat;
  const src = await pictureKept(folder, path);
  if (stat === undefined || src === null || isHeic(stat.mediaType)) return null;
  return { stat, whole: new Uint8Array(await (await fetch(src)).arrayBuffer()) };
}

/** The picture as the folder has it now, loaded unless the browser has that very version. */
export function pictureNow(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<string> {
  const key = keyOf(folder, path);
  const onItsWay = coming.get(key);
  if (onItsWay !== undefined) return onItsWay;
  const done = load(client, folder, path)
    .then((src) => {
      known.set(key, Date.now());
      return src;
    })
    .finally(() => coming.delete(key));
  coming.set(key, done);
  return done;
}

async function load(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<string> {
  const key = keyOf(folder, path);
  const kept = await pictureKept(folder, path);
  if (kept !== null && Date.now() - (known.get(key) ?? 0) < ASK_AGAIN_MS) return kept;
  const files = client.port(WorkspaceFilesPort);
  if (kept !== null && placeOf(key) === addressOf(key, await files.stat({ folder, path })))
    return kept;
  const file = await openedFiles(client).look(folder, path);
  const address = addressOf(key, file.stat);
  if (file.stat.size > MOST_BYTES || undrawable.has(address))
    throw new Error("This file cannot be displayed in the text.");
  const bytes = bytesOf(file);
  let picture: Blob;
  if (bytes !== null) picture = new Blob([bytes as BlobPart], { type: file.stat.mediaType });
  else {
    const turn = line.then(async () => {
      const link = await files.downloadLink({ folder, path });
      const answer = await fetch(link.path);
      if (!answer.ok) throw new Error(`The server returned ${answer.status}.`);
      return answer.blob();
    });
    line = turn.catch(() => undefined);
    picture = await turn;
  }
  try {
    const shown = await drawable(picture);
    const src = makeReady(address, shown);
    const { naturalWidth: width, naturalHeight: height } = await drawn(src);
    void keep(key, { stat: file.stat, width, height }, shown);
    return src;
  } catch (failure) {
    undrawable.add(address);
    throw failure;
  }
}

/** `src` as an image, once the browser has read it; rejects for one it cannot draw. */
function drawn(src: string): Promise<HTMLImageElement> {
  return new Promise((done, failed) => {
    const image = new Image();
    image.onload = () => done(image);
    image.onerror = () => failed(new Error("The browser cannot display this image."));
    image.src = src;
  });
}
