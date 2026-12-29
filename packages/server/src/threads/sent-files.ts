/**
 * The files sent in a thread, as a chat reads them that does not hold them. A message names each by an address of omp's
 * (`local://<name>`, contracts `core/attached-files.ts`), which each chat's tools look up in the chat's own folder; the
 * files lie beside the chat that led the thread as they were sent. Any other chat is told their paths.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type SentFile,
  type SessionFilePath,
  splitAppNotice,
  splitAttached,
  splitHostContext,
  withAppNotice,
} from "@omp-app/contracts";
import { localRootOf } from "../modules/A1/paste-files/paste-file-store";

/** `message`, whose files lie beside the chat with this file, for another chat. */
export function withFilePaths(message: string, chatFile: SessionFilePath): string {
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
 * and is followed by the app's own lines.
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
