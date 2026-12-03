/**
 * UTF-8 and base64 for file bytes, without `TextDecoder` (Hermes does not have one): text is shown only when its bytes
 * are valid UTF-8, as the web viewer's `decodeText` does, and the first part of a long file may end inside a character.
 */

/**
 * The text of `bytes`, or null when they are not valid UTF-8 (a binary file). With `cut`, bytes that end inside a
 * character (the first part of a longer file) are dropped rather than refused.
 */
export function decodeUtf8(bytes: Uint8Array, cut = false): string | null {
  const parts: string[] = [];
  const codes: number[] = [];
  let at = 0;
  while (at < bytes.length) {
    const lead = bytes[at] as number;
    let code: number;
    let more: number;
    let least: number;
    if (lead < 0x80) [code, more, least] = [lead, 0, 0];
    else if (lead >= 0xc2 && lead < 0xe0) [code, more, least] = [lead & 0x1f, 1, 0x80];
    else if (lead >= 0xe0 && lead < 0xf0) [code, more, least] = [lead & 0x0f, 2, 0x800];
    else if (lead >= 0xf0 && lead < 0xf5) [code, more, least] = [lead & 0x07, 3, 0x10000];
    else return null;
    if (at + more >= bytes.length && more > 0) {
      if (!cut) return null;
      // A character cut at the end: whatever of it is there must still be continuation bytes.
      for (let next = at + 1; next < bytes.length; next++)
        if (((bytes[next] as number) & 0xc0) !== 0x80) return null;
      break;
    }
    for (let next = 1; next <= more; next++) {
      const byte = bytes[at + next] as number;
      if ((byte & 0xc0) !== 0x80) return null;
      code = (code << 6) | (byte & 0x3f);
    }
    if (code < least || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null;
    codes.push(code);
    at += more + 1;
    if (codes.length >= 8192) {
      parts.push(String.fromCodePoint(...codes));
      codes.length = 0;
    }
  }
  parts.push(String.fromCodePoint(...codes));
  return parts.join("");
}

/** The UTF-8 bytes of `text`. */
export function encodeUtf8(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000)
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
  }
  return Uint8Array.from(out);
}

/** Bytes from base64 (the server's file chunks). */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

/** Base64 of bytes, in slices so a big chunk never makes one huge argument list. */
export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
