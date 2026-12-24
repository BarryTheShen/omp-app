import type { ChatHostImage } from "@omp-app/contracts/chat-host";

/** The image types omp's models read. */
export const IMAGE_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
];

/**
 * The images one message may carry, in bytes: the app's connection takes 16 MB a message (Bun's default), and base64
 * makes the bytes a third larger.
 */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** An image in the message box, waiting to be sent. */
export interface Attachment {
  readonly id: string;
  readonly name: string;
  readonly bytes: number;
  readonly image: ChatHostImage;
  /** Its size in pixels, for its marker in the text (`[Image #N, WxH]`); absent when it could not be read. */
  readonly size?: { readonly width: number; readonly height: number };
}

/** The picture of a message that came back (an edited one, one that did not go), as the box holds it. */
export const asAttachment = (image: ChatHostImage, index: number): Attachment => ({
  id: crypto.randomUUID(),
  name: `image ${index + 1}`,
  bytes: Math.floor((image.data.length * 3) / 4),
  image,
});

/** A heavier picture goes as a light copy when there is one: a wide screen's screenshot is 1 to 3 MB as a PNG. */
const HEAVY_BYTES = 300 * 1024;
/**
 * The longest side of that copy. omp gives a model 1,568 points at most; in a thread it is also looked at closely, and an
 * agent cuts parts out of it.
 */
const LONGEST_SIDE = 2560;
const COPY_QUALITY = 0.9;

interface Picture {
  readonly file: Blob;
  /** In pixels; absent where the browser cannot decode it. */
  readonly size?: { readonly width: number; readonly height: number };
}

/** A picture as it goes with the message. */
async function madeReady(file: Blob): Promise<Picture> {
  if (typeof createImageBitmap !== "function") return { file };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { file };
  }
  const { width, height } = bitmap;
  const copy = await lightCopy(file, bitmap).catch(() => undefined);
  bitmap.close();
  return copy ?? { file, size: { width, height } };
}

/** A heavy PNG or JPEG as a WebP; undefined when it goes as it is (a GIF may move, a WebP is light already). */
async function lightCopy(file: Blob, bitmap: ImageBitmap): Promise<Picture | undefined> {
  const heavy =
    file.size > HEAVY_BYTES && (file.type === "image/png" || file.type === "image/jpeg");
  if (!heavy || typeof OffscreenCanvas !== "function") return undefined;
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const size = {
    width: Math.max(1, Math.round(bitmap.width * scale)),
    height: Math.max(1, Math.round(bitmap.height * scale)),
  };
  const canvas = new OffscreenCanvas(size.width, size.height);
  const pen = canvas.getContext("2d");
  if (pen === null || !givesBackWhatIsDrawn(pen)) return undefined;
  pen.imageSmoothingQuality = "high";
  pen.drawImage(bitmap, 0, 0, size.width, size.height);
  const copy = await canvas.convertToBlob({ type: "image/webp", quality: COPY_QUALITY });
  // A browser that cannot write WebP (Safari) gives a PNG.
  return copy.type === "image/webp" && copy.size < file.size / 2 ? { file: copy, size } : undefined;
}

/** A browser that hides its canvas from fingerprinting (Firefox's `resistFingerprinting`) gives back noise for a picture. */
function givesBackWhatIsDrawn(pen: OffscreenCanvasRenderingContext2D): boolean {
  const drawn = [12, 120, 228];
  pen.fillStyle = `rgb(${drawn.join(",")})`;
  pen.fillRect(0, 0, 1, 1);
  const read = pen.getImageData(0, 0, 1, 1).data;
  pen.clearRect(0, 0, 1, 1);
  return drawn.every((colour, index) => Math.abs(colour - (read[index] ?? 0)) <= 4);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In slices: one call with every byte as an argument overflows the stack.
  for (let start = 0; start < bytes.length; start += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/**
 * Sorts pasted, dropped or picked files for the next message: the pictures omp's models read go with it while the
 * message's pictures stay within {@link MAX_IMAGE_BYTES}; every other file, and a picture past that, comes back in
 * `others`, to be uploaded to the chat's folder (#2830).
 */
export async function readImages(
  files: readonly File[],
  alreadyBytes: number,
  /** The most pictures that go in; the others come back in `others`. */
  room = Number.POSITIVE_INFINITY,
): Promise<{ readonly added: readonly Attachment[]; readonly others: readonly File[] }> {
  const added: Attachment[] = [];
  const others: File[] = [];
  let total = alreadyBytes;
  for (const file of files) {
    if (!IMAGE_TYPES.includes(file.type) || added.length >= room) {
      others.push(file);
      continue;
    }
    const { file: goes, size } = await madeReady(file);
    if (total + goes.size > MAX_IMAGE_BYTES) {
      others.push(file);
      continue;
    }
    total += goes.size;
    added.push({
      id: crypto.randomUUID(),
      name: file.name === "" ? "image" : file.name,
      bytes: goes.size,
      image: {
        type: "image",
        data: toBase64(new Uint8Array(await goes.arrayBuffer())),
        mimeType: goes.type,
      },
      ...(size === undefined ? {} : { size }),
    });
  }
  return { added, others };
}
