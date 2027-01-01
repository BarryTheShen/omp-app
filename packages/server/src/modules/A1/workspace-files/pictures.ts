import type {
  PictureSize,
  WorkspacePictureSizesArgs,
  WorkspacePictureSizesResult,
  WorkspaceRelativePath,
} from "@omp-app/contracts";
import { folderRoot, followInside } from "./paths";
import { openFile } from "./read";

/** A JPEG tells its size after what its camera and editors wrote, a small picture of it among that. */
const HEAD_BYTES = 256 * 1024;

const word = (head: Buffer, from: number, to: number): string => head.toString("latin1", from, to);

function png(head: Buffer): PictureSize | null {
  if (head.length < 24 || word(head, 1, 4) !== "PNG" || word(head, 12, 16) !== "IHDR") return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

function gif(head: Buffer): PictureSize | null {
  if (head.length < 10 || word(head, 0, 4) !== "GIF8") return null;
  return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
}

function webp(head: Buffer): PictureSize | null {
  if (head.length < 30 || word(head, 0, 4) !== "RIFF" || word(head, 8, 12) !== "WEBP") return null;
  switch (word(head, 12, 16)) {
    case "VP8 ":
      return { width: head.readUInt16LE(26) & 0x3fff, height: head.readUInt16LE(28) & 0x3fff };
    case "VP8L": {
      const bits = head.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case "VP8X":
      return { width: head.readUIntLE(24, 3) + 1, height: head.readUIntLE(27, 3) + 1 };
    default:
      return null;
  }
}

/** Whether a photo's EXIF says that it lies on its side: shown, its width is its height. */
function onItsSide(exif: Buffer): boolean {
  if (exif.length < 14 || word(exif, 0, 4) !== "Exif") return false;
  const tiff = exif.subarray(6);
  const little = word(tiff, 0, 2) === "II";
  const short = (at: number): number => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const tags = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (tags + 2 > tiff.length) return false;
  const end = Math.min(tiff.length - 12, tags + 2 + (short(tags) - 1) * 12);
  for (let at = tags + 2; at <= end; at += 12) if (short(at) === 0x0112) return short(at + 8) >= 5;
  return false;
}

function jpeg(head: Buffer): PictureSize | null {
  if (head.length < 4 || head.readUInt16BE(0) !== 0xffd8) return null;
  let side = false;
  for (let at = 2; at + 9 <= head.length && head[at] === 0xff; ) {
    const kind = head[at + 1] as number;
    if (kind === 0xff) {
      at += 1;
      continue;
    }
    // The frame's head, of whatever coding; the three between them are tables.
    if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) {
      const [height, width] = [head.readUInt16BE(at + 5), head.readUInt16BE(at + 7)];
      return side ? { width: height, height: width } : { width, height };
    }
    const end = at + 2 + head.readUInt16BE(at + 2);
    if (kind === 0xe1) side ||= onItsSide(head.subarray(at + 4, end));
    at = end;
  }
  return null;
}

/** The size a picture's first bytes tell: PNG, GIF, WebP and JPEG; null for another kind, or none. */
export function sizeIn(head: Buffer): PictureSize | null {
  const size = png(head) ?? gif(head) ?? webp(head) ?? jpeg(head);
  return size === null || size.width === 0 || size.height === 0 ? null : size;
}

async function sizeOf(root: string, path: WorkspaceRelativePath): Promise<PictureSize | null> {
  try {
    const { handle } = await openFile((await followInside(root, path)).real, path);
    try {
      const head = Buffer.allocUnsafe(HEAD_BYTES);
      const { bytesRead } = await handle.read(head, 0, HEAD_BYTES, 0);
      return sizeIn(head.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    // Not there, or outside the folder: the text says so itself as it asks for the picture.
    return null;
  }
}

/** How large the pictures at `paths` are, in their order. */
export async function pictureSizes(
  args: WorkspacePictureSizesArgs,
): Promise<WorkspacePictureSizesResult> {
  const root = await folderRoot(args.folder);
  const sizes: (PictureSize | null)[] = [];
  for (const path of args.paths) sizes.push(await sizeOf(root, path));
  return { sizes };
}
