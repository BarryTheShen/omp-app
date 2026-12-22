import type { AppClient } from "@omp-app/client";
import { AppFailure, ChatSessionPort, type ThreadId } from "@omp-app/contracts";

/**
 * The first message of each chat just started, here or on another device (`readFirstPrompts`). omp writes a new chat's
 * file only once its first reply is done, so until then the server has no title for the chat: the chat list names it by
 * this message.
 */
const firstPrompts = new Map<ThreadId, string>();

/** Keeps the chat's first message; later ones, and a message of images only, change nothing. */
export function noteFirstPrompt(threadId: ThreadId, text: string): void {
  if (text.trim() === "" || firstPrompts.has(threadId)) return;
  firstPrompts.set(threadId, text);
}

export function firstPromptOf(threadId: ThreadId): string | undefined {
  return firstPrompts.get(threadId);
}

/** Servers from before `firstPrompts` (#2825): their chats stay "New chat" until omp writes the file. */
const older = new WeakSet<AppClient>();

/** Reads the first messages of the chats just started that this device does not know; whether it got any. */
export async function readFirstPrompts(
  client: AppClient,
  starting: readonly ThreadId[],
): Promise<boolean> {
  const threadIds = starting.filter((id) => firstPromptOf(id) === undefined);
  if (threadIds.length === 0 || older.has(client)) return false;
  try {
    const named = await client.port(ChatSessionPort).firstPrompts({ threadIds });
    for (const { threadId, text } of named) noteFirstPrompt(threadId, text);
    return named.length > 0;
  } catch (failure) {
    if (failure instanceof AppFailure && failure.appError.code === "not_found") older.add(client);
    return false;
  }
}
