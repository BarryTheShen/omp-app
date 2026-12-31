/**
 * The pictures sent with a thread's opening or a message, by thread and name, kept once read: a picture of a thread
 * never changes. One sent from here is known already, so it shows at once and is not fetched back
 * over the link it has just gone up. Shared by the web and the phone.
 */
import type { AppClient } from "@omp-app/client";
import {
  type WorkThreadEntry,
  type WorkThreadId,
  type WorkThreadImageUpload,
  WorkThreadsPort,
} from "@omp-app/contracts";
import type { Attachment } from "../../chat/attachments";
import { outboxOf } from "./threads";

/** A box's pictures, as a message to the server carries them. */
export const uploadsOf = (pictures: readonly Attachment[]): WorkThreadImageUpload[] =>
  pictures.map(({ image }) => ({
    data: image.data,
    // Only the types the server takes get into a box (`readImages`).
    mimeType: image.mimeType as WorkThreadImageUpload["mimeType"],
  }));

type Picture = Pick<WorkThreadImageUpload, "data"> & { readonly mimeType: string };
/** The entries that carry pictures. */
export type PictureEntry = WorkThreadEntry & { readonly type: "created" | "message" };

/** The ones shown last, the newest last: whole pictures, and the app stays open for days. */
const READ = new Map<string, Promise<Picture>>();
const PICTURES_KEPT = 40;

/** The `index`th picture of `entry`, a message in `thread`. */
export function readPicture(
  client: AppClient,
  thread: WorkThreadId,
  entry: PictureEntry,
  index: number,
): Promise<Picture> {
  const name = entry.images?.[index]?.name ?? "";
  const key = `${thread}/${name}`;
  let read = READ.get(key);
  if (read === undefined) {
    const own = outboxOf(client).picturesOf(thread, entry)?.[index];
    read =
      own === undefined
        ? client.port(WorkThreadsPort).image({ id: thread, name })
        : Promise.resolve(own);
    // A read that failed is tried again the next time the picture is drawn.
    read.catch(() => READ.delete(key));
  }
  READ.delete(key);
  READ.set(key, read);
  for (const oldest of READ.keys()) {
    if (READ.size <= PICTURES_KEPT) break;
    READ.delete(oldest);
  }
  return read;
}
