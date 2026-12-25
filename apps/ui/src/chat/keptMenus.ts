/**
 * What the message box's `/` and `@` menus listed last in a folder, kept on this device: they open with it at once, also
 * while the link is not up yet or dead, and the server's answer replaces it.
 */
import { FileSearchCandidate } from "@omp-app/contracts";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { checkedBy, FOLDERS_KEPT, type LastSeen, lastSeenOf, ownLastSeenOf } from "../lastSeen";

/** omp's commands in a folder (its skills and prompts are the folder's). */
export const keptCommands: (folder: string) => LastSeen<readonly ChatHostCommand[]> = ownLastSeenOf(
  "commands",
  FOLDERS_KEPT,
);

const files = lastSeenOf(
  "mention-files",
  FOLDERS_KEPT,
  checkedBy<readonly FileSearchCandidate[]>(FileSearchCandidate.array()),
);

/** Keeps what the folder was found to have for `query`: only what a bare `@` lists. */
export function keepFiles(
  folder: string,
  query: string,
  found: readonly FileSearchCandidate[],
): void {
  if (query === "") files(folder).set(found);
}

/** Those of the folder's kept files that match `query`, for a menu whose own answer has not come. */
export function keptFiles(folder: string, query: string): readonly FileSearchCandidate[] {
  const needle = query.toLowerCase();
  return (files(folder).get() ?? []).filter(({ path }) => path.toLowerCase().includes(needle));
}
