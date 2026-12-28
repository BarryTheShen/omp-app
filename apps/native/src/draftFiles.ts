/**
 * The phone's own copy of each unsent text (`ChatDraft`, shared with the web app, which keeps its copy in IndexedDB):
 * one small file a draft in the app's documents, so what was typed survives the app quitting; the server's copy follows
 * a moment later and reaches the other devices.
 */
import { Directory, File, Paths } from "expo-file-system";
import { type DraftKeeper, keepDraftsIn } from "../../ui/src/chat/drafts";
import { deleteWhole, readWhole, writeWhole } from "./wholeFile";

const folder = new Directory(Paths.document, "drafts");

/** A draft's key as a file name (keys hold `:` and ids). */
const fileOf = (key: string): File => new File(folder, `${encodeURIComponent(key)}.txt`);

/** One after the other: a write goes on after its call, and a text cleared meanwhile must not come back by it. */
let last: Promise<unknown> = Promise.resolve();
function next<T>(step: () => T | Promise<T>): Promise<T> {
  const done = last.then(step);
  last = done.catch(() => undefined);
  return done;
}

const read = (key: string): string | undefined => readWhole(fileOf(key)) ?? undefined;
async function write(key: string, text: string | undefined): Promise<void> {
  if (text === undefined) return deleteWhole(fileOf(key));
  if (!folder.exists) folder.create({ intermediates: true });
  await writeWhole(fileOf(key), text);
}

const files: DraftKeeper = {
  get: (key) => next(() => read(key)),
  set: (key, text) => next(() => write(key, text)),
  del: (key) => next(() => write(key, undefined)),
  update: (key, change) => next(() => write(key, change(read(key)))),
};

keepDraftsIn(files);
