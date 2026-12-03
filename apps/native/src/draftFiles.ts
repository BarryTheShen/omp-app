/**
 * The phone's own copy of each unsent text (`ChatDraft`, shared with the web app, which keeps its copy in IndexedDB):
 * one small file a draft in the app's documents, so what was typed survives the app quitting; the server's copy follows
 * a moment later and reaches the other devices.
 */
import { Directory, File, Paths } from "expo-file-system";
import { type DraftKeeper, keepDraftsIn } from "../../ui/src/chat/drafts";

const folder = new Directory(Paths.document, "drafts");

/** A draft's key as a file name (keys hold `:` and ids). */
const fileOf = (key: string): File => new File(folder, `${encodeURIComponent(key)}.txt`);

const files: DraftKeeper = {
  async get(key) {
    const file = fileOf(key);
    return file.exists ? file.text() : undefined;
  },
  async set(key, text) {
    if (!folder.exists) folder.create({ intermediates: true });
    fileOf(key).write(text);
  },
  async del(key) {
    const file = fileOf(key);
    if (file.exists) file.delete();
  },
};

keepDraftsIn(files);
