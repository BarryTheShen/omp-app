/**
 * Where the views the phone shares with the web keep what they showed last (`apps/ui/src/lastSeen.ts`): a file a value
 * under `Documents/last-seen/`, per server, so a launch shows the Usage tab's and the Dashboard's numbers at once.
 */
import { Directory, File, Paths } from "expo-file-system";
import type { LastSeenStorage } from "../../ui/src/lastSeen";
import { serverName } from "./chatCache";

const kept = new Directory(Paths.document, "last-seen");

/** A number made of all of `text`: another text has another one. */
function numberOf(text: string): string {
  let [one, two] = [0xdeadbeef, 0x41c6ce57];
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    one = Math.imul(one ^ code, 2654435761);
    two = Math.imul(two ^ code, 1597334677);
  }
  return `${(one >>> 0).toString(36)}-${(two >>> 0).toString(36)}`;
}
/** A file's name holds 255 bytes: a longer one (a file deep in its folders) is cut, and ends in its number. */
const nameOf = (whole: string): string =>
  whole.length <= 200 ? whole : `${whole.slice(0, 160).replaceAll("%", "_")}-${numberOf(whole)}`;

export function lastSeenFiles(origin: string): LastSeenStorage {
  const file = (key: string) =>
    new File(kept, `${nameOf(`${serverName(origin)}-${encodeURIComponent(key)}`)}.json`);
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
