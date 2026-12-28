/// <reference lib="webworker" />
import libheif from "libheif-js/libheif-wasm/libheif-bundle.mjs";

/** Reads the first picture of a HEIC file (`heic.ts`): its pixels, or null where it holds none that can be read. */
addEventListener("message", async ({ data }: MessageEvent<ArrayBuffer>) => {
  const [picture] = new (libheif().HeifDecoder)().decode(new Uint8Array(data));
  if (picture === undefined) {
    postMessage(null);
    return;
  }
  const [width, height] = [picture.get_width(), picture.get_height()];
  const pixels = new ImageData(width, height);
  const read = await new Promise<unknown>((done) => picture.display(pixels, done));
  if (read === null) postMessage(null);
  else postMessage(pixels, [pixels.data.buffer]);
});
