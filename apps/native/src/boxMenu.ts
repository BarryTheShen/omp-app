/**
 * The message box's `/` and `@` menu, as the omp app's: `/` at the box's start lists omp's commands (name or alias
 * holding what is typed, those that start with it first), `@` in a word lists the chat folder's files and folders. The
 * trigger rules are the web app's (`triggers.ts`), shared in place.
 */
import type { FileSearchCandidate } from "@omp-app/contracts";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import {
  findTrigger,
  folderMention,
  matchCommands,
  mentionText,
  replaceTrigger,
  type Trigger,
} from "../../ui/src/chat/triggers";

export type { Trigger };

/** One row of the menu: a command, or a file or folder of the chat's folder. */
export type MenuRow =
  | { readonly kind: "command"; readonly key: string; readonly command: ChatHostCommand }
  | {
      readonly kind: "file";
      readonly key: string;
      readonly path: string;
      readonly folder: boolean;
    };

/** At most this many rows: the menu sits above the box and scrolls past a few. */
export const MAX_ROWS = 50;

/** What the caret is in: a `/` command or an `@` mention, or nothing (no menu). */
export function triggerAt(text: string, caret: number): Trigger | null {
  return findTrigger(text, caret);
}

/** The rows for a trigger: omp's matching commands, or the files found for the mention. */
export function menuRows(
  trigger: Trigger,
  commands: readonly ChatHostCommand[],
  files: readonly FileSearchCandidate[],
): readonly MenuRow[] {
  if (trigger.kind === "command")
    return matchCommands(commands, trigger.query)
      .slice(0, MAX_ROWS)
      .map((command) => ({ kind: "command", key: `/${command.name}`, command }));
  return files.slice(0, MAX_ROWS).map((file) => ({
    kind: "file",
    key: `@${file.path}`,
    path: file.path,
    folder: file.kind === "directory",
  }));
}

/**
 * The box once a row is chosen, and whether the menu stays open: a command becomes `/name ` (the menu closes); a file
 * its mention, `@path ` (closes); a folder `@folder/`, which keeps the menu open on that folder's files.
 */
export function chooseRow(
  text: string,
  trigger: Trigger,
  row: MenuRow,
): { readonly text: string; readonly caret: number; readonly staysOpen: boolean } {
  if (row.kind === "command")
    return { ...replaceTrigger(text, trigger, `/${row.command.name} `), staysOpen: false };
  if (row.folder) {
    const path = row.path.endsWith("/") ? row.path : `${row.path}/`;
    return { ...replaceTrigger(text, trigger, folderMention(path)), staysOpen: true };
  }
  return { ...replaceTrigger(text, trigger, mentionText(row.path)), staysOpen: false };
}
