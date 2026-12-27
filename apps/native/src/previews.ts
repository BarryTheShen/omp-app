/**
 * Files of chats' folders that iOS shows by itself, as Safari does (`Preview`): PDF, the documents of Word, PowerPoint,
 * Excel, Pages, Numbers and Keynote, a camera's pictures, sound and video; and those the server makes the pages of a PDF
 * of (OpenDocument). It shows one from a file, so each comes whole into the app's cache first: one shown before stands
 * there at once, and a changed one is another file. iOS empties the cache when it needs the room.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  MAX_FILE_CHUNK_BYTES,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { Directory, File, Paths } from "expo-file-system";
import { isWhole, type OpenedFile } from "../../ui/src/panels/files/openedFiles";
import { whyNoPages } from "../../ui/src/panels/files/pages";
import { MEDIA_BYTES } from "../../ui/src/panels/files/viewer";
import { type DownloadProgress, downloadInto } from "./fileTransfer";
import { numberOf } from "./numberOf";

/** What iOS shows, by the end of a name: it goes by that as well. */
const SHOWN =
  /\.(?:pdf|rtf|docx?|docm|dotx?|pptx?|pptm|ppsx?|potx?|xlsx?|xlsm|xltx?|pages|numbers|key|heic|heif|tiff?|mp4|m4v|mov|mp3|m4a|aac|wav|flac)$/i;
/** These may be plain text inside; another one that is has only its name from them (`server.key`). */
const TEXT_INSIDE = /\.(?:pdf|rtf)$/i;
/** How many are kept; the ones that came longest ago go first. */
const KEPT = 12;

const folder = new Directory(Paths.cache, "previews");

/** Whether iOS shows files of such a name. */
export const isDrawnByIos = (path: string): boolean => SHOWN.test(path);

/** Whether iOS shows the file; a longer one than the app's other viewers take is only shared. */
export const isPreviewed = (path: WorkspaceRelativePath, file: OpenedFile): boolean =>
  isDrawnByIos(path) &&
  file.stat.size <= MEDIA_BYTES &&
  (file.text === undefined || TEXT_INSIDE.test(path));

const keyOf = (origin: string, at: FolderPath, path: WorkspaceRelativePath): string =>
  numberOf(`${origin}\0${at}\0${path}`);

/** A file here says by its name whose it is and which version, so nothing else is written down. */
function fileOf(
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
  { modifiedMs, size, hash }: WorkspaceStatResult,
): File {
  const version = [modifiedMs, size, /^[0-9a-f]+$/.test(hash ?? "") ? hash : ""].join("_");
  // The pages the server made of a file that iOS does not show are a PDF.
  const end = SHOWN.exec(path)?.[0].toLowerCase() ?? ".pdf";
  return new File(folder, `${keyOf(origin, at, path)}_${version}${end}`);
}

/** Where this version of the file is on the phone; null when it is not. */
export function previewHere(
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
  stat: WorkspaceStatResult,
): string | null {
  const file = fileOf(origin, at, path, stat);
  return file.exists ? file.uri : null;
}

const kept = (): File[] =>
  folder.exists ? folder.list().filter((one): one is File => one instanceof File) : [];

/** The file as it was shown last, whatever its folder holds now. */
export function previewKept(
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
): { readonly stat: WorkspaceStatResult; readonly uri: string } | null {
  const key = `${keyOf(origin, at, path)}_`;
  const [file] = kept()
    .filter(({ name }) => name.startsWith(key) && SHOWN.test(name))
    .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0));
  if (file === undefined) return null;
  const [modifiedMs, size, hash] = file.name.slice(key.length).replace(SHOWN, "").split("_");
  return {
    stat: {
      kind: "file",
      modifiedMs: Number(modifiedMs),
      size: Number(size),
      hash: hash || null,
      mediaType: "application/octet-stream",
    },
    uri: file.uri,
  };
}

/** Puts a file there unless it is: whole before it has its name, so that one cut off is brought again. */
async function put(on: File, write: (part: File) => Promise<void>): Promise<string> {
  if (on.exists) return on.uri;
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  const part = new File(folder, `${on.name}.new`);
  await write(part);
  await part.move(on);
  const newest = kept().sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0));
  for (const old of newest.slice(KEPT)) old.delete();
  return on.uri;
}

/** Brings the file to the phone, unless it is there: out of `file` when it came whole, else by the server's link. */
export function bringPreview(
  client: AppClient,
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
  file: OpenedFile,
  progress?: DownloadProgress,
  signal?: AbortSignal,
): Promise<string> {
  return put(fileOf(origin, at, path, file.stat), async (part) => {
    if (isWhole(file)) {
      if (file.text !== undefined) await part.write(file.text);
      else await part.write(file.bytes ?? "", { encoding: "base64" });
      return;
    }
    const link = await client.port(WorkspaceFilesPort).downloadLink({ folder: at, path });
    await downloadInto(client, origin, at, path, link, part, progress, signal);
  });
}

/** Brings the pages the server makes of a file, unless they are there. */
export function bringPages(
  client: AppClient,
  origin: string,
  at: FolderPath,
  path: WorkspaceRelativePath,
  { stat }: OpenedFile,
  progress?: DownloadProgress,
  signal?: AbortSignal,
): Promise<string> {
  return put(fileOf(origin, at, path, stat), async (part) => {
    const files = client.port(WorkspaceFilesPort);
    const made = await files.pages({ folder: at, path });
    if (made.state !== "ready") throw new Error(whyNoPages(made));
    if (part.exists) part.delete();
    part.create();
    for (let offset = 0; offset < made.size; offset += MAX_FILE_CHUNK_BYTES) {
      signal?.throwIfAborted();
      progress?.(offset, made.size);
      const length = Math.min(MAX_FILE_CHUNK_BYTES, made.size - offset);
      const { bytes } = await files.readPages({ pages: made.pages, offset, length });
      await part.write(bytes, { append: true, encoding: "base64" });
    }
  });
}

/** Puts a page of ours (`framed.ts`) where iOS shows files from. */
export const bringPage = (page: string): Promise<string> =>
  put(new File(folder, `page_${numberOf(page)}.html`), (part) => part.write(page));
