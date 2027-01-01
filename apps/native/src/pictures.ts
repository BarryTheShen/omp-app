/**
 * The pictures of chats' folders that text on the phone names by their path (`PictureView`). A longer one is downloaded
 * by the server's link, on a connection of its own, so what the person asks for meanwhile does not wait behind it, and
 * one after the other. Each stays in the app's cache with its size: seen once, it shows at once the next time, in a box
 * of the right height, and is only asked about whether it is still the same. iOS empties the cache when it needs room.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { Directory, File, Paths } from "expo-file-system";
import { Image } from "react-native";
import { isWhole, openedFiles } from "../../ui/src/panels/files/openedFiles";
import { downloadInto } from "./fileTransfer";
import { numberOf } from "./numberOf";

/** A picture on the phone, and its size in its own pixels. */
export interface Picture {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

interface Kept {
  /** The chat's file as it was then. */
  readonly stat: WorkspaceStatResult;
  /** Its file's name here: iOS moves the app's folders with an update. */
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

/** The pictures kept; the ones shown longest ago go first. */
const KEPT = 200;
/** A longer one opens with a tap only. */
const MOST_BYTES = 16 * 1024 * 1024;
/** One that comes back into view within this time is not asked about again. */
const ASK_AGAIN_MS = 60_000;

/** Why a picture is not shown in the text, though its file opens. */
export class NotShown extends Error {}

const folder = new Directory(Paths.cache, "pictures");
const list = () => new File(folder, "list.json");
let read: Map<string, Kept> | null = null;

function all(): Map<string, Kept> {
  if (read !== null) return read;
  try {
    const on = list();
    read = new Map(on.exists ? (JSON.parse(on.textSync()) as [string, Kept][]) : []);
  } catch {
    // Not readable: each picture is loaded once more.
    read = new Map();
  }
  return read;
}

const keyOf = (origin: string, at: FolderPath, path: WorkspaceRelativePath): string =>
  `${origin}\0${at}\0${path}`;

function remember(key: string, picture: Kept): void {
  const kept = all();
  const before = kept.get(key);
  kept.delete(key);
  kept.set(key, picture);
  const gone = [...kept.keys()].slice(0, -KEPT).map((oldest) => {
    const { name } = kept.get(oldest) as Kept;
    kept.delete(oldest);
    return name;
  });
  if (before !== undefined && before.name !== picture.name) gone.push(before.name);
  for (const name of gone) {
    const file = new File(folder, name);
    if (file.exists) file.delete();
  }
  try {
    void list().write(JSON.stringify([...kept]));
  } catch {
    // Known for this run of the app only.
  }
}

/** The picture as it was shown last, of the server at `origin`; null when the phone does not have it. */
export function pictureKept(
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
): Picture | null {
  const kept = all().get(keyOf(origin, at, path));
  if (kept === undefined) return null;
  const file = new File(folder, kept.name);
  return file.exists ? { uri: file.uri, width: kept.width, height: kept.height } : null;
}

/** The picture's file as it was shown last, for the screen a tap on it opens. */
export function pictureFile(
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
): { readonly stat: WorkspaceStatResult; readonly uri: string } | null {
  const picture = pictureKept(origin, at, path);
  const stat = all().get(keyOf(origin, at, path))?.stat;
  return picture === null || stat === undefined ? null : { stat, uri: picture.uri };
}

/** Pictures on their way, so one named twice comes once. */
const coming = new Map<string, Promise<Picture>>();
let line: Promise<unknown> = Promise.resolve();
/** When each was last known to be the folder's own version. */
const known = new Map<string, number>();

/** The picture as the folder has it now, loaded unless the phone has that very version. */
export function pictureNow(
  client: AppClient,
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
): Promise<Picture> {
  const key = keyOf(origin, at, path);
  const onItsWay = coming.get(key);
  if (onItsWay !== undefined) return onItsWay;
  const kept = pictureKept(origin, at, path);
  if (kept !== null && Date.now() - (known.get(key) ?? 0) < ASK_AGAIN_MS)
    return Promise.resolve(kept);
  const done = load(client, origin, at, path, kept)
    .then((picture) => {
      known.set(key, Date.now());
      return picture;
    })
    .finally(() => coming.delete(key));
  coming.set(key, done);
  return done;
}

async function load(
  client: AppClient,
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
  kept: Picture | null,
): Promise<Picture> {
  const key = keyOf(origin, at, path);
  const files = client.port(WorkspaceFilesPort);
  /** Another version of the picture is another file. */
  const nameOf = ({ modifiedMs, size }: { modifiedMs: number; size: number }): string =>
    `${numberOf(`${key}\0${modifiedMs}\0${size}`)}${/\.\w+$/.exec(path)?.[0] ?? ""}`;
  if (kept?.uri.endsWith(nameOf(await files.stat({ folder: at, path })))) return kept;
  const file = await openedFiles(client).look(at, path);
  if (file.stat.size > MOST_BYTES)
    throw new NotShown(
      `This image is ${Math.round(file.stat.size / 1024 / 1024)} MB. Tap to open it.`,
    );
  const name = nameOf(file.stat);
  const on = new File(folder, name);
  if (!on.exists) {
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    if (isWhole(file)) await on.write(file.bytes ?? "", { encoding: "base64" });
    else {
      const turn = line.then(async () => {
        const link = await files.downloadLink({ folder: at, path });
        // Whole before it has its name: one cut off by the app's end is loaded again.
        const part = new File(folder, `${name}.new`);
        await downloadInto(client, origin, at, path, link, part);
        await part.move(on);
      });
      line = turn.catch(() => undefined);
      await turn;
    }
  }
  const { width, height } = await Image.getSize(on.uri).catch(() => {
    throw new NotShown("This file cannot be displayed as an image. Tap to open it.");
  });
  remember(key, { stat: file.stat, name, width, height });
  return { uri: on.uri, width, height };
}

/** Forgets what was read this launch, for tests. */
export function forgetReadPictures(): void {
  read = null;
  known.clear();
}
