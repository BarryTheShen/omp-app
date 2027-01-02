/**
 * Allowing a chat's request on a computer from the person's phone. Once, at the computer and with their password, its
 * guard makes a secret and the computer shows it as a code, with its own name. The phone that scans the code makes a key
 * pair of its own, keeps the private half behind Face ID and adds the public half; the secret proves that it read the
 * code, and counts once. Each allowance is then signed with that key, over exactly what it gives and a number that the
 * guard gave out for it alone.
 *
 * The server carries all of this and never sees the secret: it cannot make an allowance, change one or use one twice.
 * What the guard keeps of a phone allows nothing either. Sudo is not among what can be signed.
 */
import { z } from "zod";
import { hmac, type Sha256, toBase64Url } from "./scan-code";

/** The secret in a code: random bytes. */
export const PHONE_SECRET_BYTES = 32;
/** How long a code can be scanned, and how long a number holds. */
export const PHONE_CODE_MS = 5 * 60_000;
export const PHONE_NUMBER_MS = 2 * 60_000;
/** The most phones a computer takes allowances from. */
export const PHONES_MAX = 5;

/** A phone's own id, which it makes once: 16 random bytes in base64url. */
export const PhoneId = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
/** The phone's name, as the computer's panel lists it. */
export const PhoneName = z.string().trim().min(1).max(60);
/** 32 bytes in base64url: a public key, a proof, or a number of the guard. */
export const PhoneText = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** An Ed25519 signature: 64 bytes in base64url. */
export const PhoneSignature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);

/** A phone that a computer takes allowances from. */
export const AccessPhone = z.strictObject({ id: PhoneId, name: PhoneName });
export type AccessPhone = z.infer<typeof AccessPhone>;

/** A folder as a phone shows and signs it. */
export interface PhoneFolder {
  readonly path: string;
  readonly write: boolean;
}

/** What a phone allows: a chat, until when, and every folder it can use then. */
export interface PhoneAllowance {
  readonly phone: string;
  /** The guard's number for this allowance. */
  readonly number: string;
  readonly threadId: string;
  readonly chat: string;
  readonly minutes: number;
  /** The chat's own folders: what it asked for, and what it was given before and keeps. */
  readonly folders: readonly PhoneFolder[];
  /** The folders that agents use there already: all chats work as one account, so this one can use them too. */
  readonly shared: readonly PhoneFolder[];
}

/** What the computer's code says: which computer it is, its own name, and the secret. */
export interface PhoneCode {
  readonly machineId: string;
  readonly name: string;
  readonly secret: string;
}

const CODE = /^omp-app-access:1:(am_[A-Za-z0-9_-]{22}):([a-z][a-z0-9-]{0,30}):([A-Za-z0-9_-]{43})$/;

export const phoneCode = ({ machineId, name, secret }: PhoneCode): string =>
  `omp-app-access:1:${machineId}:${name}:${secret}`;

/** Reads a scanned code; null for anything else. */
export function readPhoneCode(text: string): PhoneCode | null {
  const [, machineId, name, secret] = CODE.exec(text.trim()) ?? [];
  return machineId === undefined || name === undefined || secret === undefined
    ? null
    : { machineId, name, secret };
}

/** One text for the same parts on both sides: JSON, with everything but ASCII escaped. */
const textOf = (parts: readonly unknown[]): string =>
  JSON.stringify(["omp-app access phone 1", ...parts]).replace(
    /[\u007f-\uffff]/g,
    (each) => `\\u${each.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** The phone read the code with this secret, and this is its public key. */
export async function phoneAddProof(
  sha256: Sha256,
  secret: string,
  { id, name, key }: AccessPhone & { readonly key: string },
): Promise<string> {
  const bytes = await sha256(Uint8Array.from(secret, (each) => each.charCodeAt(0)));
  return toBase64Url(await hmac(sha256, bytes, textOf(["add", id, name, key])));
}

const pairs = (folders: readonly PhoneFolder[]) => folders.map(({ path, write }) => [path, write]);

/** What a phone signs when its person allows exactly this: ASCII. */
export const phoneAllowText = ({
  phone,
  number,
  threadId,
  chat,
  minutes,
  folders,
  shared,
}: PhoneAllowance): string =>
  textOf(["allow", phone, number, threadId, chat, minutes, pairs(folders), pairs(shared)]);
