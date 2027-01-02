/**
 * Pairing by a code that a paired device shows: the link its QR code holds, and what each side works out of the code's
 * secret by itself. The secret never leaves the two: the scanning device sends what only its holder can work out
 * (`id`, `scanned`), the server answers in kind (`server`), and both show the same six digits (`number`).
 *
 * A server that did not make the code cannot answer, and a number made for another host is another number. Against a
 * false code of a false server only the person helps, who is asked for the host's name before anything is sent.
 */

/** SHA-256 as the platform has it. */
export type Sha256 = (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/** A code's secret: 16 random bytes in base64url. */
export const SCAN_SECRET_BYTES = 16;
/** What a scanning device keeps to itself until it collects its key: 32 random bytes. */
export const SCANNER_BYTES = 32;
/** 32 bytes in base64url: a hash, a proof, or a scanner's own bytes. */
export const SCAN_TEXT_SHAPE = /^[A-Za-z0-9_-]{43}$/;

const LINK =
  /^(https?):\/\/((?:[a-z0-9-]+\.)*[a-z0-9-]+|\[[0-9a-f:]+\])(:\d{1,5})?\/?#scan=([A-Za-z0-9_-]{22})$/i;
/** The only hosts a link without encryption may name: this computer itself. */
const OWN_COMPUTER = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

export interface ScanLink {
  /** The server's address, as every request to it starts. */
  readonly origin: string;
  /** Its name with the port, as the person is asked for it and as the number is made for it. */
  readonly host: string;
  readonly secret: string;
}

/** What a shown code's QR opens: the app's page with the secret in the fragment, which a browser keeps to itself. */
export function scanLink(address: string, secret: string): string {
  return `${address.replace(/\/+$/, "")}/#scan=${secret}`;
}

/** Reads a scanned link; null for anything else, an address without encryption included. */
export function readScanLink(text: string): ScanLink | null {
  const [, scheme = "", name = "", port = "", secret = ""] = LINK.exec(text.trim()) ?? [];
  if (secret === "") return null;
  const protocol = scheme.toLowerCase();
  if (protocol !== "https" && !OWN_COMPUTER.test(name)) return null;
  const host = `${name.toLowerCase()}${port}`;
  return { origin: `${protocol}://${host}`, host, secret };
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Bytes in base64url, without padding: written out, as React Native has neither Buffer nor a base64url of its own. */
export function toBase64Url(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const [first = 0, second = 0, third = 0] = bytes.subarray(at, at + 3);
    const three = (first << 16) | (second << 8) | third;
    const letters = Math.min(4, bytes.length - at + 1);
    for (let letter = 0; letter < letters; letter += 1)
      text += LETTERS[(three >> (18 - 6 * letter)) & 63];
  }
  return text;
}

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (each) => each.charCodeAt(0));

/** HMAC-SHA-256 of an ASCII text, with a key of 32 bytes. */
export async function hmac(sha256: Sha256, key: Uint8Array, text: string): Promise<Uint8Array> {
  const padded = (pad: number, rest: Uint8Array): Uint8Array => {
    const bytes = new Uint8Array(64 + rest.length).fill(pad, 0, 64);
    key.forEach((byte, at) => {
      bytes[at] = byte ^ pad;
    });
    bytes.set(rest, 64);
    return bytes;
  };
  return sha256(padded(0x5c, await sha256(padded(0x36, ascii(text)))));
}

/** What a shown code's holder works out of its secret; `by` is the hash of the scanning device's own bytes. */
export interface ScanProofs {
  /** Names the code to the server that made it. */
  id(): Promise<string>;
  /** The scanning device holds the code. */
  scanned(by: string): Promise<string>;
  /** The server made the code. */
  server(by: string): Promise<string>;
  /** The six digits both screens show. */
  number(by: string, host: string): Promise<string>;
}

/** One scan of a code: what the device sends for it (`PairingScan`), and what it keeps to itself. */
export interface Scan {
  readonly sends: { readonly scan: string; readonly proof: string; readonly by: string };
  /** Its own bytes, sent only as it collects its key (`PairingClaim.scanner`). */
  readonly scanner: string;
  /** The proof the server's answer must hold: any other server did not make the code. */
  readonly expects: string;
  readonly number: string;
}

/** Works a scan out; `own` are 32 random bytes made for it. */
export async function scanOf(sha256: Sha256, link: ScanLink, own: Uint8Array): Promise<Scan> {
  const proofs = scanProofs(sha256, link.secret);
  const by = toBase64Url(await sha256(own));
  return {
    sends: { scan: await proofs.id(), proof: await proofs.scanned(by), by },
    scanner: toBase64Url(own),
    expects: await proofs.server(by),
    number: await proofs.number(by, link.host),
  };
}

export function scanProofs(sha256: Sha256, secret: string): ScanProofs {
  const key = sha256(ascii(secret));
  const made = async (label: string, ...parts: readonly string[]) =>
    hmac(sha256, await key, ["omp-app scan", label, ...parts].join("\n"));
  return {
    id: async () => toBase64Url(await made("id")),
    scanned: async (by) => toBase64Url(await made("scanned", by)),
    server: async (by) => toBase64Url(await made("server", by)),
    async number(by, host) {
      const [a = 0, b = 0, c = 0, d = 0] = await made("number", by, host);
      const drawn = a * 2 ** 24 + b * 2 ** 16 + c * 2 ** 8 + d;
      return String(drawn % 1_000_000).padStart(6, "0");
    },
  };
}
