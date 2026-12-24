/**
 * A message from Workbench's boxes (a thread's reply, "Message the Workbench"), on the web and the phone: the chat that
 * gets it, the folder its files go into, the thread it opens, and what the person wrote in a thread.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  PasteFileStore,
  splitAttached,
  type ThreadId,
  type WorkThreadEntry,
  withAttached,
} from "@omp-app/contracts";
import { threadFromMessage } from "./threads";

/** The chat a thread's messages go to: the one that owns it, or the main chat for a thread no chat owns. */
export const threadChat = (
  owner: ThreadId | null,
  mainChat: ThreadId | null | undefined,
): ThreadId | null => owner ?? mainChat ?? null;

/**
 * That chat's own folder (omp's `local://`), which its files go up into: asked of the server, as the chat need not be open
 * here. Undefined with no chat, or on a server that cannot say: the box then takes no files.
 */
export function chatFolder(
  client: AppClient,
  chat: ThreadId | null,
): (() => Promise<FolderPath>) | undefined {
  if (chat === null || !client.hasCapability("host.chat-folder")) return undefined;
  return async () => (await client.port(PasteFileStore).folder({ threadId: chat })).folder;
}

/** The thread a message opens: its first words are the title, or what came with it when there are none. */
export function threadOpened(
  message: string,
  images: number,
): { readonly title: string; readonly text: string } {
  const { text: words, files } = splitAttached(message);
  const made = threadFromMessage(words);
  const [first] = files;
  const named =
    first === undefined
      ? images === 1
        ? "An image"
        : `${images} images`
      : files.length === 1
        ? // Cut as first words are.
          (threadFromMessage(first.name)?.title ?? "A file")
        : `${files.length} files`;
  return { title: made?.title ?? named, text: withAttached(made?.text ?? words.trim(), files) };
}

/** What the person wrote in a thread, oldest first, without the files named under it (⚡'s Sent). */
export const sentIn = (entries: readonly WorkThreadEntry[]): readonly string[] =>
  entries.flatMap((entry) => {
    if ((entry.type !== "message" && entry.type !== "created") || entry.by.kind !== "person")
      return [];
    const words = splitAttached(entry.text).text.trim();
    return words === "" ? [] : [words];
  });
