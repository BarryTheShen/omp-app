import { crc32 } from "node:zlib";

/** A ZIP of these files, stored as they are; `names` as bytes too, so a test can write any. */
export function zipOf(files: Iterable<readonly [name: string | Buffer, content: string]>): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const [name, content] of files) {
    const [path, body] = [Buffer.from(name), Buffer.from(content)];
    // What both headers say: version, flags (names in UTF-8), stored, 2026-12-26 10:30, sum, sizes, the name's length.
    const said = Buffer.alloc(26);
    said.writeUInt16LE(20, 0);
    said.writeUInt16LE(typeof name === "string" ? 0x800 : 0, 2);
    said.writeUInt16LE((10 << 11) | (30 << 5), 6);
    said.writeUInt16LE((46 << 9) | (12 << 5) | 26, 8);
    said.writeUInt32LE(crc32(body), 10);
    said.writeUInt32LE(body.length, 14);
    said.writeUInt32LE(body.length, 18);
    said.writeUInt16LE(path.length, 22);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    directory.push(Buffer.from("PK\x01\x02\x14\0", "latin1"), said, rest, path);
    const file = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), said, path, body]);
    parts.push(file);
    at += file.length;
  }
  const listed = Buffer.concat(directory);
  const count = directory.length / 4;
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(Math.min(count, 0xffff), 8);
  end.writeUInt16LE(Math.min(count, 0xffff), 10);
  end.writeUInt32LE(listed.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, listed, end]);
}
