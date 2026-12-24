/**
 * Files in the message box (#2830). A picture still goes to the model with the message; any other file is uploaded to the
 * chat's own folder on the server, omp's `local://`, as it is attached, and the message names it in a paragraph after
 * the text (`vendor/collab-web/lib/attached.ts`). omp's tools read such a file as `local://<name>` and move it where
 * they are asked.
 */
import type { SentFile } from "@omp-app/contracts";

/** The largest file a message takes, in bytes: the server's upload limit (`MAX_UPLOAD_BYTES`). */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

const lines = (value: string): readonly string[] =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));

/**
 * Whether a paste holds files a file manager copied (#2833): their `file://` addresses (`text/uri-list`), or, as GNOME
 * Files gives a page its copied files, their paths as its only text, one per line. Text copied from a page or a program
 * is neither, and goes in as text.
 */
export function pastesCopiedFiles(uriList: string, text: string): boolean {
  if (lines(uriList).some((line) => line.startsWith("file://"))) return true;
  const paths = lines(text);
  return (
    paths.length > 0 && paths.every((line) => line.startsWith("file://") || line.startsWith("/"))
  );
}

/** A file in the message box, waiting to be sent. */
export interface AttachedFile {
  readonly id: string;
  /** Its name in the chat's folder: the file's own, or `name (n).ext` when the folder holds that name. */
  readonly name: string;
  /** Its size as the chip and the message say it ("2.4 MB"). */
  readonly size: string;
  /** The share uploaded so far, 0 to 1; null once the file is in the chat's folder. */
  readonly progress: number | null;
  /** Why it is not in the chat's folder: its chip stays, to try again or take out. */
  readonly failed?: string | undefined;
  /** Uploaded from this box and not sent: taking it out of the box takes it out of the folder too. */
  readonly own: boolean;
}

/** The file of a message that came back, as the box holds it: it is in the chat's folder already. */
export const asAttachedFile = ({ name, size }: SentFile): AttachedFile => ({
  id: crypto.randomUUID(),
  name,
  size,
  progress: null,
  own: false,
});
