/**
 * The files sent with a message, as the model of a harness other than omp gets them. A message names each by an address of
 * the app's own (`local://<name>`, contracts `core/attached-files.ts`), and so it stands in the chat's file and on every
 * screen; but only omp's tools can open that. The model is told the file's path in its place, each time it is given the
 * message: also as a harness reads back what was said from the chat's file.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type SentFile,
  splitAppNotice,
  splitAttached,
  splitHostContext,
  withAppNotice,
} from "@omp-app/contracts";
import { localRootOf } from "../modules/A1/paste-files/paste-file-store";

/** `message`, of the chat with this file, for its harness's model. */
export function withFilePaths(message: string, chatFile: string): string {
  const folder = localRootOf(chatFile);
  const notice = splitAppNotice(message);
  if (notice !== null) {
    const paragraphs = notice.text.split("\n\n").map((each) => inNotice(each, folder));
    return withAppNotice(notice.source, paragraphs.join("\n\n"));
  }
  // What the person has open in another app follows the files, and stays as it is.
  const { text: said } = splitHostContext(message);
  const { text, files } = splitAttached(said);
  if (files.length === 0) return message;
  return [
    text === "" ? "" : `${text}\n\n`,
    listed(files, folder).join("\n"),
    message.slice(said.length),
  ].join("");
}

const listed = (files: readonly SentFile[], folder: string): string[] => [
  "Attached files:",
  ...files.map(({ name, size }) => `- \`${join(folder, name)}\` (${size})`),
];

/**
 * A paragraph of a notice. What the person wrote in a thread stands in it with the list of their files, which may be set in
 * and is followed by the app's own lines. The files of a thread that another chat leads are in that one's folder: their list
 * stays as it is.
 */
function inNotice(paragraph: string, folder: string): string {
  const margin = /^ */.exec(paragraph)?.[0] ?? "";
  const { text, files } = splitAttached(
    paragraph.slice(margin.length).replaceAll(`\n${margin}`, "\n"),
  );
  if (text !== "" || !files.some(({ name }) => existsSync(join(folder, name)))) return paragraph;
  return listed(files, folder)
    .map((line) => margin + line)
    .join("\n");
}
