/**
 * A file that is written whole or not at all. iOS ends the app without asking, also in the middle of a write, and one
 * written in place is empty or half there then: every word it held is gone. The new one is written beside it and then
 * takes its place.
 */
import { File } from "expo-file-system";

const besideOf = (file: File): File => new File(`${file.uri}.new`);

export async function writeWhole(file: File, text: string): Promise<void> {
  const beside = besideOf(file);
  await beside.write(text);
  await beside.move(file, { overwrite: true });
}

/** Its text; null where there is none. */
export function readWhole(file: File): string | null {
  if (file.exists) return file.textSync();
  // The app ended after the old one went and before the new one came.
  const beside = besideOf(file);
  return beside.exists ? beside.textSync() : null;
}

export function deleteWhole(file: File): void {
  for (const each of [file, besideOf(file)]) if (each.exists) each.delete();
}
