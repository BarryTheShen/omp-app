/**
 * What a message from Workbench's boxes (a thread's reply, "Message the Workbench") may hold and what becomes of it: the
 * pictures the server takes, the chat whose folder its files go into, the thread a message opens, and what the person
 * wrote in a thread.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  PasteFileStore,
  splitAttached,
  type ThreadId,
  WORK_THREAD_IMAGE_BYTES_MAX,
  WORK_THREAD_IMAGE_TYPES,
  WORK_THREAD_IMAGES_MAX,
  type WorkThreadEntry,
  withAttached,
} from "@omp-app/contracts";
import { onRenamed } from "../../ui/src/panels/workbench/kept";
import { threadFromMessage } from "../../ui/src/panels/workbench/threads";
import type { PickedImage } from "./attachments";
import { type Attached, boxAttachments } from "./boxAttachments";

// A thread opened while on its way to the server has another id once it is there: what is attached to the reply begun
// in it goes along, as its text does.
onRenamed((from, to) => boxAttachments.move(from, to));

const TYPES: ReadonlySet<string> = new Set(WORK_THREAD_IMAGE_TYPES);
/** The bytes a base64 text holds. */
const bytesOf = (data: string): number => Math.floor((data.length * 3) / 4);

/** The pictures of `picked` that may join what the box holds: one too many or too large is left out, the next may fit. */
function fitting(held: readonly Attached[], picked: readonly PickedImage[]): PickedImage[] {
  const pictures = held.flatMap((each) => (each.kind === "image" ? [each.picked.image] : []));
  let count = pictures.length;
  let bytes = pictures.reduce((sum, { data }) => sum + bytesOf(data), 0);
  return picked.filter(({ image }) => {
    const more = bytesOf(image.data);
    if (
      count >= WORK_THREAD_IMAGES_MAX ||
      !TYPES.has(image.mimeType) ||
      bytes + more > WORK_THREAD_IMAGE_BYTES_MAX
    )
      return false;
    count += 1;
    bytes += more;
    return true;
  });
}

/** As the server takes them: at most 8 pictures, 10 MB in all, of the types omp's models read. */
export const threadPictures = {
  of: fitting,
  refusal: "Not added: PNG, JPEG, GIF or WebP, at most 8 pictures and 10 MB a message.",
} as const;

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
