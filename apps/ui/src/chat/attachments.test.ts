import { afterEach, describe, expect, test, vi } from "vitest";
import { MAX_IMAGE_BYTES, readImages } from "./attachments";

const png = (name: string, size = 4) =>
  new File([new Uint8Array(size).fill(7)], name, { type: "image/png" });

describe("readImages", () => {
  test("an image becomes base64 in omp's image shape; any other file comes back to be uploaded", async () => {
    const notes = new File(["notes"], "notes.txt", { type: "text/plain" });
    const { added, others } = await readImages([png("shot.png"), notes], 0);
    expect(added.map(({ name, bytes, image }) => ({ name, bytes, image }))).toEqual([
      {
        name: "shot.png",
        bytes: 4,
        image: { type: "image", data: "BwcHBw==", mimeType: "image/png" },
      },
    ]);
    expect(others).toEqual([notes]);
  });

  test("an image past the message's limit, with those already in the box, comes back as a file; a smaller one still fits", async () => {
    const big = png("big.png", 2 * 1024 * 1024);
    const { added, others } = await readImages(
      [big, png("small.png", 1024)],
      MAX_IMAGE_BYTES - 1024 * 1024,
    );
    expect(added.map((attachment) => attachment.name)).toEqual(["small.png"]);
    expect(others).toEqual([big]);
  });
});

describe("a heavy picture", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  /** A browser that decodes any picture to `width` by `height`, and whose canvas writes `copy`. */
  function browser(options: {
    width?: number;
    height?: number;
    copy?: { bytes: number; type?: string };
    reads?: readonly number[];
  }) {
    const drawn: number[][] = [];
    const { width = 3840, height = 2160, copy = { bytes: 90_000 }, reads } = options;
    vi.stubGlobal("createImageBitmap", async () => ({ width, height, close: () => undefined }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          let colour = [0, 0, 0];
          return {
            set fillStyle(to: string) {
              colour = (to.match(/\d+/g) ?? []).map(Number);
            },
            fillRect: () => undefined,
            clearRect: () => undefined,
            getImageData: () => ({ data: reads ?? colour }),
            drawImage: (_bitmap: unknown, ...place: number[]) => drawn.push(place),
          };
        }
        async convertToBlob({ type }: { type: string }) {
          return new Blob([new Uint8Array(copy.bytes)], { type: copy.type ?? type });
        }
      },
    );
    return drawn;
  }
  const read = async (file: File) => {
    const { added } = await readImages([file], 0);
    return added.map(({ bytes, size, image }) => [bytes, size, image.mimeType])[0];
  };

  test("goes as a light copy of at most 2,560 points", async () => {
    const drawn = browser({});
    expect(await read(png("wide.png", 2_000_000))).toEqual([
      90_000,
      { width: 2560, height: 1440 },
      "image/webp",
    ]);
    expect(drawn).toEqual([[0, 0, 2560, 1440]]);
    // One that is over the message's limit by itself fits then, and stands in its place.
    const { added, others } = await readImages([png("huge.png", MAX_IMAGE_BYTES + 1)], 0);
    expect([added.length, others.length]).toEqual([1, 0]);
  });

  test("goes as it is when it is light, moves, or its copy would not be the picture or not much smaller", async () => {
    const heavy = png("heavy.png", 400_000);
    const itself = [400_000, { width: 3840, height: 2160 }, "image/png"];
    browser({});
    expect(await read(png("light.png", 200_000))).toEqual([200_000, itself[1], "image/png"]);
    const moving = new File([new Uint8Array(400_000)], "moves.gif", { type: "image/gif" });
    expect(await read(moving)).toEqual([400_000, itself[1], "image/gif"]);
    // Safari writes no WebP.
    browser({ copy: { bytes: 90_000, type: "image/png" } });
    expect(await read(heavy)).toEqual(itself);
    // A browser guarded against fingerprinting gives back noise.
    browser({ reads: [255, 255, 255] });
    expect(await read(heavy)).toEqual(itself);
    browser({ copy: { bytes: 300_000 } });
    expect(await read(heavy)).toEqual(itself);
  });
});
