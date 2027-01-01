/** What Workbench's boxes (a thread's reply, "Message the Workbench") hold on the phone beside their text. */
import {
  WORK_THREAD_IMAGE_BYTES_MAX,
  WORK_THREAD_IMAGE_TYPES,
  WORK_THREAD_IMAGES_MAX,
} from "@omp-app/contracts";
import { keepAttachedIn } from "../../ui/src/panels/workbench/kept";
import type { PickedImage } from "./attachments";
import { type Attached, boxAttachments, pictureChip } from "./boxAttachments";

keepAttachedIn({
  // A thread opened while on its way to the server has another id once it is there: what is attached to the reply begun
  // in it goes along, as its text does.
  rename: (from, to) => boxAttachments.move(from, to),
  // Its files stay named in the text, as those of a chat's message that comes back do.
  giveBack: ({ box, text, images }) => {
    const pictures = images.map((image) => pictureChip({ type: "image", ...image }));
    if (pictures.length > 0) boxAttachments.change(box, (now) => [...pictures, ...now]);
    return text;
  },
});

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
  refusal:
    "Could not add the image. Use PNG, JPEG, GIF or WebP, with at most 8 images and 10 MB per message.",
} as const;
