/**
 * The link the app was started with (a notification's chat, the widget's thread), given once. iOS keeps it for as long
 * as the app runs and gives it again after every reload in place, for an update or a theme: hours later the app then
 * opened that chat in the place of those that were open.
 */
import { File, Paths } from "expo-file-system";
import { Linking } from "react-native";

const reloaded = () => new File(Paths.document, "reloaded.txt");

let given = false;

/** The app is about to load itself again: its next run was started by nobody's link. `off`: it is not after all. */
export function markReload(off = false): void {
  // An update or a theme taken at the start, before the link was followed: the next run follows it.
  if (!off && !given) return;
  try {
    const mark = reloaded();
    if (!off) mark.writeSync("1");
    else if (mark.exists) mark.delete();
  } catch {
    // A full disk: the link is followed once more.
  }
}

/** The link that started this run; null when none did, and when it was given before. */
export async function startLink(): Promise<string | null> {
  const again = given || reloaded().exists;
  given = true;
  markReload(true);
  return again ? null : ((await Linking.getInitialURL()) ?? null);
}

/** As a new run of the app has it, for tests. */
export function forgetStart(): void {
  given = false;
}
