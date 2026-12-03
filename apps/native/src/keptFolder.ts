/**
 * The folder chosen last on this phone (`folder.json` in the app's documents), as the web app keeps it in the browser
 * (`apps/ui/src/folders/folder.ts`): the list shows its chats and New chat starts one there.
 */
import { FolderPath } from "@omp-app/contracts";
import { File, Paths } from "expo-file-system";

const kept = () => new File(Paths.document, "folder.json");

/** The folder chosen last; null when none was, or what is kept is not a folder path. */
export function keptFolder(): FolderPath | null {
  try {
    const file = kept();
    if (!file.exists) return null;
    const parsed = FolderPath.safeParse(JSON.parse(file.textSync()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Keeps `folder` as the chosen one; null forgets the choice. */
export function keepFolder(folder: FolderPath | null): void {
  try {
    const file = kept();
    if (folder === null) {
      if (file.exists) file.delete();
      return;
    }
    if (!file.exists) file.create();
    file.write(JSON.stringify(folder));
  } catch {
    // A file that cannot be written only means the launch folder shows next time.
  }
}
