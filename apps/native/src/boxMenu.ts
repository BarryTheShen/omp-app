/**
 * The message box's `/` and `@` menu, as the omp app's: `/` at the box's start lists omp's commands (name or alias
 * holding what is typed, those that start with it first), `@` in a word lists the other chats, the chat folder's files and
 * folders and then omp's extensions' rows (a note app's pages, say). The trigger rules are the web app's (`triggers.ts`), shared in
 * place.
 */
import type { FileSearchCandidate } from "@omp-app/contracts";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import {
  type ChatToMention,
  mentionChat,
  type OfferedChats,
} from "../../ui/src/chat/chatsToMention";
import {
  type BoxState,
  findTrigger,
  folderMention,
  matchCommands,
  mentionText,
  type OfferedRow,
  replaceTrigger,
  type Trigger,
} from "../../ui/src/chat/triggers";

export type { Trigger };

/** One row of the menu: a command, a chat, a file or folder of the chat's folder, or an extension's row (the box once taken). */
export type MenuRow =
  | { readonly kind: "command"; readonly key: string; readonly command: ChatHostCommand }
  | { readonly kind: "chat"; readonly key: string; readonly chat: ChatToMention }
  | {
      readonly kind: "file";
      readonly key: string;
      readonly path: string;
      readonly folder: boolean;
    }
  | {
      readonly kind: "extension";
      readonly key: string;
      readonly label: string;
      readonly detail: string | undefined;
      readonly result: BoxState;
    };

/** At most this many rows: the menu sits above the box and scrolls past a few. */
export const MAX_ROWS = 50;

/**
 * What the caret is in: a `/` command or an `@` mention, or nothing (no menu). `taken` are the labels of mentions the
 * box holds already (`shortenMentions`): finished, never searched again.
 */
export function triggerAt(
  text: string,
  caret: number,
  taken: Iterable<string> = [],
): Trigger | null {
  return findTrigger(text, caret, taken);
}

/**
 * The rows for a trigger: omp's matching commands, or for a mention the chats known here, the files found, the extensions'
 * rows and the chats the server found besides.
 */
export function menuRows(
  trigger: Trigger,
  commands: readonly ChatHostCommand[],
  files: readonly FileSearchCandidate[],
  extensions: readonly OfferedRow[] = [],
  chats: OfferedChats = { first: [], more: [] },
): readonly MenuRow[] {
  if (trigger.kind === "command")
    return matchCommands(commands, trigger.query)
      .slice(0, MAX_ROWS)
      .map((command) => ({ kind: "command", key: `/${command.name}`, command }));
  const found = files.slice(0, MAX_ROWS).map(
    (file): MenuRow => ({
      kind: "file",
      key: `@${file.path}`,
      path: file.path,
      folder: file.kind === "directory",
    }),
  );
  const offered = extensions.map(
    (row, index): MenuRow => ({
      kind: "extension",
      key: `extension:${index}:${row.label}`,
      label: row.label,
      detail: row.detail,
      result: row.result,
    }),
  );
  const named = (chat: ChatToMention): MenuRow => ({ kind: "chat", key: `chat:${chat.id}`, chat });
  return [...chats.first.map(named), ...found, ...offered, ...chats.more.map(named)];
}

/**
 * The box once a row is chosen, and whether the menu stays open: a command becomes `/name ` (the menu closes); a file
 * its mention, `@path ` (closes); a folder `@folder/`, which keeps the menu open on that folder's files; a chat the link
 * its name stands for (`taken`: those the box holds), and an extension's row the box it answered with (both close).
 */
export function chooseRow(
  text: string,
  trigger: Trigger,
  row: MenuRow,
  taken: ReadonlyMap<string, string> = new Map(),
): { readonly text: string; readonly caret: number; readonly staysOpen: boolean } {
  if (row.kind === "chat")
    return { ...mentionChat(text, trigger, row.chat, taken), staysOpen: false };
  if (row.kind === "extension") return { ...row.result, staysOpen: false };
  if (row.kind === "command")
    return { ...replaceTrigger(text, trigger, `/${row.command.name} `), staysOpen: false };
  if (row.folder) {
    const path = row.path.endsWith("/") ? row.path : `${row.path}/`;
    return { ...replaceTrigger(text, trigger, folderMention(path)), staysOpen: true };
  }
  return { ...replaceTrigger(text, trigger, mentionText(row.path)), staysOpen: false };
}
