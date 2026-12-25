/**
 * UTF-8 and base64 for file bytes, without `TextDecoder` (Hermes does not have one): text is shown only when its bytes
 * are valid UTF-8, as the web viewer's `decodeText` does, and the first part of a long file may end inside a character.
 */

/** How many characters at the end of `binary` (a byte each) begin a UTF-8 character that is not all there. */
function cutShort(binary: string): number {
  for (let back = 1; back <= Math.min(3, binary.length); back++) {
    const byte = binary.charCodeAt(binary.length - back);
    if ((byte & 0xc0) === 0x80) continue;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return length > back ? back : 0;
  }
  return 0;
}

/**
 * The text of a file's bytes, given as the server sent them (base64, piece by piece), or null when they are not valid
 * UTF-8 (a binary file). With `cut`, bytes that end inside a character (the first part of a longer file) are dropped
 * rather than refused. The engine's own `atob` and `decodeURIComponent` do the work: a loop over every byte in
 * JavaScript, which Hermes only interprets, held the app for 0.2 s with half a megabyte.
 */
export function decodeText(pieces: readonly string[], cut = false): string | null {
  const texts: string[] = [];
  let rest = "";
  for (const piece of pieces) {
    const binary = rest + atob(piece);
    const short = cutShort(binary);
    rest = short === 0 ? "" : binary.slice(-short);
    const whole = short === 0 ? binary : binary.slice(0, -short);
    if (!/[\x80-\xff]/.test(whole)) texts.push(whole);
    else {
      try {
        // It refuses what is not UTF-8: overlong forms, lone surrogates, bytes out of place.
        texts.push(decodeURIComponent(escape(whole)));
      } catch {
        return null;
      }
    }
  }
  return rest !== "" && !cut ? null : texts.join("");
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
