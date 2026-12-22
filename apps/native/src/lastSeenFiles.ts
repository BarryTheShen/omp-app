/**
 * Where the views the phone shares with the web keep what they showed last (`apps/ui/src/lastSeen.ts`): a file a value
 * under `Documents/last-seen/`, per server, so a launch shows the Usage tab's and the Dashboard's numbers at once.
 */
import { Directory, File, Paths } from "expo-file-system";
import type { LastSeenStorage } from "../../ui/src/lastSeen";
import { serverName } from "./chatCache";

const kept = new Directory(Paths.document, "last-seen");

export function lastSeenFiles(origin: string): LastSeenStorage {
  const file = (key: string) =>
    new File(kept, `${serverName(origin)}-${encodeURIComponent(key)}.json`);
  return {
    getItem: (key) => {
      const on = file(key);
      return on.exists ? on.textSync() : null;
    },
    setItem: (key, value) => {
      if (!kept.exists) kept.create({ intermediates: true });
      file(key).write(value);
    },
    removeItem: (key) => {
      const on = file(key);
      if (on.exists) on.delete();
    },
  };
}
