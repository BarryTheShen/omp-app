/**
 * Allowing a chat's request on a computer from the person's phone. Once, at the computer and with their password, its
 * guard makes a key and shows it as a code; the phone that scans it keeps the key behind Face ID and adds itself. Each
 * allowance is then signed with that key, over exactly what it gives and a number that the guard gave out for it alone.
 *
 * The server carries all of this and never sees the key: it cannot make an allowance, change one or use one twice. The
 * phone and the guard work the proofs out with the functions here. Sudo is not among what can be signed.
 */
import { z } from "zod";
import { hmac, type Sha256, toBase64Url } from "./scan-code";

/** The key in a code: random bytes. */
export const PHONE_KEY_BYTES = 32;
/** How long a code can be scanned, and how long a number holds. */
export const PHONE_CODE_MS = 5 * 60_000;
export const PHONE_NUMBER_MS = 2 * 60_000;
/** The most phones a computer takes allowances from. */
export const PHONES_MAX = 5;

/** A phone's own id, which it makes once: 16 random bytes in base64url. */
export const PhoneId = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
/** The phone's name, as the computer's panel lists it. */
export const PhoneName = z.string().trim().min(1).max(60);
/** 32 bytes in base64url: a proof, or a number of the guard. */
export const PhoneText = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** A phone that a computer takes allowances from. */
export const AccessPhone = z.strictObject({ id: PhoneId, name: PhoneName });
export type AccessPhone = z.infer<typeof AccessPhone>;

/** What a phone allows: a chat, its time and its folders. */
export interface PhoneAllowance {
  readonly phone: string;
  /** The guard's number for this allowance. */
  readonly number: string;
  readonly threadId: string;
  readonly chat: string;
  readonly minutes: number;
  readonly folders: readonly { readonly path: string; readonly write: boolean }[];
}

const CODE = /^omp-app-access:1:(am_[A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{43})$/;

/** What the computer's code says: which computer it is, and the key. */
export const phoneCode = (machineId: string, key: string): string =>
  `omp-app-access:1:${machineId}:${key}`;

/** Reads a scanned code; null for anything else. */
export function readPhoneCode(
  text: string,
): { readonly machineId: string; readonly key: string } | null {
  const [, machineId, key] = CODE.exec(text.trim()) ?? [];
  return machineId === undefined || key === undefined ? null : { machineId, key };
}

/** One text for the same parts on both sides: JSON, with everything but ASCII escaped. */
const signed = (parts: readonly unknown[]): string =>
  JSON.stringify(parts).replace(
    /[\u007f-\uffff]/g,
    (each) => `\\u${each.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

async function proof(sha256: Sha256, key: string, parts: readonly unknown[]): Promise<string> {
  const bytes = await sha256(Uint8Array.from(key, (each) => each.charCodeAt(0)));
  return toBase64Url(await hmac(sha256, bytes, signed(["omp-app access phone 1", ...parts])));
}

/** The phone has the code's key, and has this id and name. */
export const phoneAddProof = (
  sha256: Sha256,
  key: string,
  { id, name }: AccessPhone,
): Promise<string> => proof(sha256, key, ["add", id, name]);

/** The phone's person allows exactly this. */
export const phoneAllowProof = (
  sha256: Sha256,
  key: string,
  { phone, number, threadId, chat, minutes, folders }: PhoneAllowance,
): Promise<string> =>
  proof(sha256, key, [
    "allow",
    phone,
    number,
    threadId,
    chat,
    minutes,
    folders.map(({ path, write }) => [path, write]),
  ]);
