/**
 * One string value of a property list's top dictionary, from its bytes: an XML plist (as Expo writes `Expo.plist` into
 * the project) or a binary one (`bplist00`, as Xcode turns it into in the built app). Enough for the publish script to
 * read an installed build's runtime version; no other plist types are read.
 */

const decoder = new TextDecoder();

function xmlString(text: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`<key>${escaped}</key>\\s*<string>([^<]*)</string>`).exec(text)?.[1];
}

/** Reads `size` bytes at `at` as an unsigned big-endian number. */
function uint(bytes: Uint8Array, at: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i += 1) value = value * 256 + (bytes[at + i] ?? 0);
  return value;
}

function binaryString(bytes: Uint8Array, key: string): string | undefined {
  // The trailer: 6 unused bytes, the offset size, the reference size, the object count, the top object, the table's place.
  const trailer = bytes.length - 32;
  const offsetSize = bytes[trailer + 6] ?? 0;
  const refSize = bytes[trailer + 7] ?? 0;
  const count = uint(bytes, trailer + 8, 8);
  const top = uint(bytes, trailer + 16, 8);
  const table = uint(bytes, trailer + 24, 8);
  const offset = (object: number): number => uint(bytes, table + object * offsetSize, offsetSize);
  /** An object's length: the marker's low nibble, or a following integer object when that is 0xF. */
  const lengthAt = (at: number): { length: number; start: number } => {
    const info = (bytes[at] ?? 0) & 0x0f;
    if (info !== 0x0f) return { length: info, start: at + 1 };
    const size = 1 << ((bytes[at + 1] ?? 0) & 0x0f);
    return { length: uint(bytes, at + 2, size), start: at + 2 + size };
  };
  const stringAt = (object: number): string | undefined => {
    if (object >= count) return undefined;
    const at = offset(object);
    const type = (bytes[at] ?? 0) >> 4;
    const { length, start } = lengthAt(at);
    if (type === 0x5) return decoder.decode(bytes.subarray(start, start + length));
    if (type === 0x6) {
      let text = "";
      for (let i = 0; i < length; i += 1)
        text += String.fromCharCode(uint(bytes, start + i * 2, 2));
      return text;
    }
    return undefined;
  };
  const dict = offset(top);
  if ((bytes[dict] ?? 0) >> 4 !== 0xd) return undefined;
  const { length, start } = lengthAt(dict);
  for (let i = 0; i < length; i += 1) {
    if (stringAt(uint(bytes, start + i * refSize, refSize)) !== key) continue;
    return stringAt(uint(bytes, start + (length + i) * refSize, refSize));
  }
  return undefined;
}

export function plistString(bytes: Uint8Array, key: string): string | undefined {
  const head = decoder.decode(bytes.subarray(0, 8));
  return head === "bplist00" ? binaryString(bytes, key) : xmlString(decoder.decode(bytes), key);
}
