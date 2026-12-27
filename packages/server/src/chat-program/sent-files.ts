/**
 * The files sent with a message, as the model of a harness other than omp gets them. A message names each by an address of
 * the app's own (`local://<name>`, contracts `core/attached-files.ts`), and so it stands in the chat's file and on every
 * screen; but only omp's tools can open that. The model is told the file's path in its place.
 */
import { join } from "node:path";
import { splitAttached, splitHostContext } from "@omp-app/contracts";
import { localRootOf } from "../modules/A1/paste-files/paste-file-store";

/** `message`, of the chat with this file, for its harness's model. */
export function withFilePaths(message: string, chatFile: string): string {
  // What the person has open in another app follows the files, and stays as it is.
  const { text: said } = splitHostContext(message);
  const { text, files } = splitAttached(said);
  if (files.length === 0) return message;
  const folder = localRootOf(chatFile);
  const named = files.map(({ name, size }) => `- \`${join(folder, name)}\` (${size})`);
  return [
    text === "" ? "" : `${text}\n\n`,
    ["Attached files:", ...named].join("\n"),
    message.slice(said.length),
  ].join("");
}
