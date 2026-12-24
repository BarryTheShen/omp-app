import type { AppClient } from "@omp-app/client";
import {
  FolderPath,
  SessionFileStore,
  type ThreadId,
  type WorkThreadList,
  type WorkThreadShares,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { listArgs } from "../../sidebar/listArgs";
import { titleOf } from "../../sidebar/title";

type Of = Pick<WorkThreadSummary, "id" | "owner">;

export const NO_SHARES: WorkThreadShares = {};

/** Whether a thread stands in a chat's Workbench: its own, or one shared with it. */
export const isOf = (thread: Of, chat: string | null, shares: WorkThreadShares): boolean =>
  thread.owner === chat || shares[thread.id]?.with.some((one) => one === chat) === true;

/**
 * The chats of a shared thread, the one that owns it first, but for `here`, the chat whose Workbench or group names
 * them; none for a thread one chat works in.
 */
export function sharedWith(
  thread: Of,
  shares: WorkThreadShares,
  here: string | null,
): readonly ThreadId[] {
  const others = shares[thread.id]?.with ?? [];
  if (others.length === 0) return [];
  return [...(thread.owner === null ? [] : [thread.owner]), ...others].filter(
    (one) => one !== here,
  );
}

/**
 * The chat a thread's entries call "This chat": the one that owns it, or in a shared thread (`shared`: the chats beside
 * its owner) the one whose Workbench it is open in.
 */
export const hereOf = (
  owner: ThreadId | null,
  shared: readonly ThreadId[],
  chat: ThreadId | null,
): ThreadId | null => (shared.length === 0 ? owner : chat);

/** A chat's name as Workbench's list has it. */
export const chatName = (list: Pick<WorkThreadList, "chats"> | null, chat: string): string =>
  list?.chats?.find((one) => one.threadId === chat)?.title ?? "A chat";

/** What a row says of the chats that share its thread: "with Research", "with Research and Mail". */
export const withWords = (names: readonly string[]): string =>
  `with ${names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}`;

/** A chat a thread can be shared with. */
export interface ChatToShare {
  readonly id: ThreadId;
  readonly name: string;
}

/** The chats to pick from: the newest ones given, then every other chat with threads, by name; none of `without`. */
export function chatsToShare(
  newest: readonly ChatToShare[],
  list: Pick<WorkThreadList, "chats"> | null,
  without: readonly ThreadId[],
): readonly ChatToShare[] {
  const taken = new Set<ThreadId>(without);
  const first = newest.filter(({ id }) => !taken.has(id));
  for (const { id } of first) taken.add(id);
  const others = (list?.chats ?? [])
    .filter((chat) => !taken.has(chat.threadId) && chat.title !== null)
    .map((chat) => ({ id: chat.threadId, name: chat.title as string }))
    .sort((left, right) => left.name.localeCompare(right.name));
  return [...first, ...others];
}

/** How many of the folder's newest chats are offered, beside every chat with threads. */
const NEWEST = 50;

/**
 * The chats a thread can be shared with, read as the choice opens (the list of chats is long, and most threads are never
 * shared): the newest of its owner's folder, then every other chat with threads.
 */
export function useChatsToShare(
  client: AppClient,
  list: WorkThreadList | null,
  owner: ThreadId | null,
  shared: readonly ThreadId[],
  open: boolean,
): { readonly chats: readonly ChatToShare[]; readonly reading: boolean } {
  const [newest, setNewest] = useState<readonly ChatToShare[] | null>(null);
  const folder = list?.chats?.find((chat) => chat.threadId === owner)?.folder ?? null;
  useEffect(() => {
    if (!open) return;
    let live = true;
    const got = (chats: readonly ChatToShare[]): void => {
      if (live) setNewest(chats);
    };
    const read = FolderPath.safeParse(folder);
    if (read.success)
      client
        .port(SessionFileStore)
        .listSessions({ folder: read.data, limit: NEWEST, ...listArgs(client) })
        .then(
          ({ sessions }) => got(sessions.map((one) => ({ id: one.id, name: titleOf(one) }))),
          // No list: the chats with threads are offered alone.
          () => got([]),
        );
    else got([]);
    return () => {
      live = false;
    };
  }, [client, folder, open]);
  const without = owner === null ? shared : [...shared, owner];
  return { chats: chatsToShare(newest ?? [], list, without), reading: newest === null };
}
