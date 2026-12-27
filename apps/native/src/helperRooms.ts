/**
 * How many rows the helpers of each unfolded chat have room for in the chat list. A row's height is fixed, so a chat's
 * block grows and shrinks by its room alone, also while its rows are still read. Pure.
 */
import type { ChatHelpers, FolderPath } from "@omp-app/contracts";

/** The chat whose helpers they are. */
export interface HelpersOf {
  readonly chat: ChatHelpers;
  readonly title: string;
  readonly folder: FolderPath | null;
}

/**
 * The room each chat gets now: as many rows as it wants, except that a block whose top is above the view (`above`) keeps
 * what it had, as everything in view would move with it.
 */
export function helperRooms(
  before: ReadonlyMap<string, number>,
  wanted: ReadonlyMap<string, number>,
  above: (chat: string) => boolean,
): ReadonlyMap<string, number> {
  return new Map(
    [...wanted].map(([chat, rows]) => {
      const had = before.get(chat);
      return [chat, had !== undefined && had !== rows && above(chat) ? had : rows];
    }),
  );
}
