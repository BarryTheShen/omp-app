import { givesBackWhatIsDrawn } from "../../canvas";
import HeicWorker from "./heic.worker?worker";

/**
 * A phone camera's pictures (HEIC, HEIF), which no browser but Safari draws. libheif, built as WebAssembly, reads one in a
 * worker of its own, so that the page goes on meanwhile: 12 megapixels take about two seconds. It is loaded with the
 * first such picture.
 */
export const isHeic = (type: string): boolean => /^image\/hei[cf]\b/.test(type);

/** The picture for an `<img>`: as it is where the browser draws it, else as a JPEG. */
export async function drawable(picture: Blob): Promise<Blob> {
  return !isHeic(picture.type) || (await draws(picture)) ? picture : asJpeg(picture);
}

async function draws(picture: Blob): Promise<boolean> {
  const image = new Image();
  image.src = URL.createObjectURL(picture);
  try {
    await image.decode();
    return true;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

async function asJpeg(picture: Blob): Promise<Blob> {
  const file = await picture.arrayBuffer();
  const worker = new HeicWorker();
  try {
    const pixels = await new Promise<ImageData | null>((done, failed) => {
      worker.onmessage = ({ data }: MessageEvent<ImageData | null>) => done(data);
      worker.onerror = ({ message }) => failed(new Error(message));
      worker.postMessage(file, [file]);
    });
    if (pixels === null) throw new Error("This file contains no image.");
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const pen = canvas.getContext("2d");
    if (pen === null || !givesBackWhatIsDrawn(pen))
      throw new Error("This browser blocks access to the image (resistFingerprinting).");
    pen.putImageData(pixels, 0, 0);
    return await new Promise((done, failed) =>
      canvas.toBlob(
        (jpeg) =>
          jpeg === null ? failed(new Error("The image is too large to display.")) : done(jpeg),
        "image/jpeg",
        0.92,
      ),
    );
  } finally {
    worker.terminate();
  }
}
