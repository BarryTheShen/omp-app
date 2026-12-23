import { describe, expect, test } from "bun:test";
import { decodeText, encodeUtf8, fromBase64, toBase64 } from "../src/utf8";

const bytes = (...values: number[]) => Uint8Array.from(values);
/** The bytes as the server sends them, a few at a time. */
const pieces = (data: Uint8Array, length = 3) =>
  Array.from({ length: Math.ceil(data.length / length) }, (_, at) =>
    toBase64(data.subarray(at * length, (at + 1) * length)),
  );

describe("decodeText", () => {
  test("reads every width of character, as the platform's decoder does", () => {
    const text = "plain, é, 中文, 😀 and a line\nbreak";
    const encoded = new TextEncoder().encode(text);
    expect(decodeText(pieces(encoded))).toBe(text);
    expect(encodeUtf8(text)).toEqual(encoded);
  });

  test("refuses bytes that are not UTF-8, so a binary file is not shown as text", () => {
    expect(decodeText(pieces(bytes(0x89, 0x50, 0x4e, 0x47)))).toBeNull(); // a PNG's first bytes
    expect(decodeText(pieces(bytes(0xc0, 0x80)))).toBeNull(); // an overlong NUL
    expect(decodeText(pieces(bytes(0xed, 0xa0, 0x80)))).toBeNull(); // a lone surrogate
    expect(decodeText(pieces(bytes(0x61, 0xe4, 0xb8)))).toBeNull(); // a character cut short, whole file
  });

  test("the first part of a long file may end inside a character; what is before it is kept", () => {
    const cut = new TextEncoder().encode("ab中").subarray(0, 4);
    expect(decodeText(pieces(cut), true)).toBe("ab");
    // Cut or not, a byte that cannot follow is still refused.
    expect(decodeText(pieces(bytes(0x61, 0xe4, 0x41)), true)).toBeNull();
  });

  test("a long text comes back whole (it is joined from parts)", () => {
    const text = "line of text 中\n".repeat(5000);
    expect(decodeText(pieces(encodeUtf8(text), 8_191))).toBe(text);
  });
});

test("base64 both ways, for chunks larger than one slice", () => {
  const data = new Uint8Array(100_000).map((_, index) => (index * 7) % 256);
  expect(fromBase64(toBase64(data))).toEqual(data);
  expect(toBase64(bytes(1, 2, 3))).toBe(Buffer.from([1, 2, 3]).toString("base64"));
});
