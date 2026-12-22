/**
 * The threads a chat read ahead (`preloadOpenThreads`), kept on the phone between launches so the next launch asks the
 * server only for threads whose entries changed. One file per chat under `Documents/thread-cache/`, the most recently
 * kept 12 chats; older builds ignore them.
 */
import type { ThreadId } from "@omp-app/contracts";
import { Directory, File, Paths } from "expo-file-system";
import type { ThreadKeep, ThreadRead } from "../../ui/src/panels/workbench/threads";

const KEPT_CHATS = 12;
const dir = () => new Directory(Paths.document, "thread-cache");
/** A chat id as a file name: letters, digits and dashes are all an id holds. */
const fileOf = (owner: ThreadId) => new File(dir(), `${owner.replace(/[^A-Za-z0-9-]/g, "_")}.json`);

export const phoneThreadKeep: ThreadKeep = {
  load: async (owner) => {
    try {
      const file = fileOf(owner);
      return file.exists ? (JSON.parse(file.textSync()) as ThreadRead[]) : [];
    } catch {
      return [];
    }
  },
  save: (owner, reads) => {
    try {
      const folder = dir();
      if (!folder.exists) folder.create({ intermediates: true });
      fileOf(owner).write(JSON.stringify(reads));
      // The least recently kept chats beyond the cap go.
      const orderFile = new File(folder, "order.json");
      let order: ThreadId[] = [];
      try {
        if (orderFile.exists) order = JSON.parse(orderFile.textSync()) as ThreadId[];
      } catch {
        order = [];
      }
      order = [...order.filter((id) => id !== owner), owner];
      for (const gone of order.splice(0, Math.max(0, order.length - KEPT_CHATS))) {
        const file = fileOf(gone);
        if (file.exists) file.delete();
      }
      orderFile.write(JSON.stringify(order));
    } catch {
      // Kept for this launch only: the next one reads the threads again.
    }
  },
};
