import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolderPath, WorkspacePictureSizesResult, WorkspaceRelativePath } from "@omp-app/contracts";
import { pictureSizes, sizeIn } from "./pictures";

const bytes = (...parts: (string | readonly number[])[]): Buffer =>
  Buffer.concat(
    parts.map((part) =>
      typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part),
    ),
  );
const big = (value: number, length: 2 | 4): number[] =>
  length === 2
    ? [value >> 8, value & 0xff]
    : [value >>> 24, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];

const PNG = bytes([0x89], "PNG\r\n\x1a\n", big(13, 4), "IHDR", big(1050, 4), big(2105, 4));
/** A JPEG's part: its kind, its length, what it holds. */
const part = (kind: number, held: Buffer): Buffer =>
  Buffer.concat([bytes([0xff, kind], big(held.length + 2, 2)), held]);
const frame = (kind: number, width: number, height: number): Buffer =>
  part(kind, bytes([8], big(height, 2), big(width, 2), [3, 1, 0x22, 0]));
/** What a camera writes: the third tag says how it was held. */
const exif = (held: number): Buffer =>
  part(
    0xe1,
    bytes("Exif\0\0", "MM", [0, 0x2a], big(8, 4), big(3, 2), [
      ...[1, 0, 0, 4, 0, 0, 0, 1, 0, 0, 0, 9],
      ...[1, 0x0f, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0],
      ...[1, 0x12, 0, 3, 0, 0, 0, 1, 0, held, 0, 0],
    ]),
  );
const START = bytes([0xff, 0xd8]);
const TABLE = part(0xc4, Buffer.alloc(30));

test("a picture's first bytes tell its size", () => {
  expect(sizeIn(PNG)).toEqual({ width: 1050, height: 2105 });
  expect(sizeIn(bytes("GIF89a", [0x2c, 1, 0x58, 2]))).toEqual({ width: 300, height: 600 });
  expect(sizeIn(Buffer.concat([START, TABLE, frame(0xc0, 640, 480)]))).toEqual({
    width: 640,
    height: 480,
  });
  // A progressive one, with a fill byte before its frame, as some encoders write.
  expect(
    sizeIn(Buffer.concat([START, part(0xe0, Buffer.alloc(14)), bytes([0xff]), frame(0xc2, 9, 7)])),
  ).toEqual({ width: 9, height: 7 });
  const webp = (kind: string, rest: readonly number[]): Buffer =>
    bytes("RIFF", big(0, 4), "WEBP", kind, big(0, 4), rest);
  expect(sizeIn(webp("VP8X", [0, 0, 0, 0, 0x2b, 1, 0, 0x57, 2, 0]))).toEqual({
    width: 300,
    height: 600,
  });
  expect(sizeIn(webp("VP8 ", [0, 0, 0, 0x9d, 1, 0x2a, 0x2c, 1, 0x58, 2]))).toEqual({
    width: 300,
    height: 600,
  });
  expect(sizeIn(webp("VP8L", [0x2f, 0x2b, 0xc1, 0x95, 0, 0, 0, 0, 0, 0]))).toEqual({
    width: 300,
    height: 600,
  });
});

test("a photo taken with the phone held upright is as high as it is shown", () => {
  const photo = (held: number): Buffer =>
    Buffer.concat([START, exif(held), frame(0xc0, 4032, 3024)]);
  expect(sizeIn(photo(1))).toEqual({ width: 4032, height: 3024 });
  expect(sizeIn(photo(6))).toEqual({ width: 3024, height: 4032 });
});

test("what is no picture, or ends too early, has no size", () => {
  for (const none of [
    bytes("only words"),
    Buffer.alloc(0),
    PNG.subarray(0, 20),
    Buffer.concat([START, TABLE]),
    Buffer.concat([START, bytes([0xff, 0xe1, 0xff, 0xff]), bytes("Exif\0\0MM")]),
    bytes([0x89], "PNG\r\n\x1a\n", big(13, 4), "IHDR", big(0, 4), big(0, 4)),
  ])
    expect(sizeIn(none)).toBeNull();
});

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "omp-app-sizes-"));
  await mkdir(join(scratch, "folder"));
  await writeFile(join(scratch, "outside.png"), PNG);
  await writeFile(join(scratch, "folder", "look.png"), PNG);
  await writeFile(join(scratch, "folder", "words.png"), "only words");
});
afterAll(() => rm(scratch, { recursive: true, force: true }));

test("the sizes come in the order asked, and nothing of a file that is not there or is no picture", async () => {
  const at = (path: string) => WorkspaceRelativePath.parse(path);
  const { sizes } = WorkspacePictureSizesResult.parse(
    await pictureSizes({
      folder: FolderPath.parse(join(scratch, "folder")),
      paths: [at("gone.png"), at("look.png"), at("words.png")],
    }),
  );
  expect(sizes).toEqual([null, { width: 1050, height: 2105 }, null]);
});
