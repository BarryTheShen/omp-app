/**
 * The person's phones that may allow a chat's job in place of the password (`access-phone.ts` of the contracts). Each
 * has a key that this guard made after the password and showed once, as a code for the phone's camera; what a phone
 * allows is signed with it, over a number given out here for that one allowance. Kept as root in the state folder
 * (`phones.json`, mode 600): a key that is read is as good as the phone.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AccessPhone,
  PHONE_CODE_MS,
  PHONE_KEY_BYTES,
  PHONE_NUMBER_MS,
  PHONES_MAX,
  type PhoneAllowance,
  PhoneText,
  phoneAddProof,
  phoneAllowProof,
  type Sha256,
} from "@omp-app/contracts";
import { z } from "zod";

const KeptPhone = AccessPhone.extend({ key: PhoneText, addedAt: z.string() }).strict();
type KeptPhone = z.infer<typeof KeptPhone>;
const PhonesFile = z.strictObject({ version: z.literal(1), phones: z.array(KeptPhone) });

/** A phone as the person is shown it. */
export type ListedPhone = Omit<KeptPhone, "key">;

/** The most numbers that wait to be used at a time; the oldest goes first. */
const NUMBERS_MAX = 20;

const sha256: Sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());
const made = (): string => randomBytes(PHONE_KEY_BYTES).toString("base64url");
/** Compared in the same time wherever they differ. */
const same = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class Phones {
  readonly #file: string;
  readonly #now: () => number;
  #phones: readonly KeptPhone[] = [];
  /** The code that is shown now; gone once a phone used it. */
  #code: { readonly key: string; readonly until: number } | null = null;
  /** The numbers given out and not used yet. */
  readonly #numbers = new Map<string, { readonly phone: string; readonly until: number }>();

  constructor(file: string, now: () => number = Date.now) {
    this.#file = file;
    this.#now = now;
  }

  /** Reads the file; one that cannot be read holds no phone. */
  async load(): Promise<void> {
    try {
      this.#phones = PhonesFile.parse(JSON.parse(await readFile(this.#file, "utf8"))).phones;
    } catch {
      this.#phones = [];
    }
  }

  list(): readonly ListedPhone[] {
    return this.#phones.map(({ key: _, ...phone }) => phone);
  }

  /** A key for the next phone, in place of one shown before. Only after the person's password. */
  show(): { readonly key: string; readonly until: number } {
    this.#code = { key: made(), until: this.#now() + PHONE_CODE_MS };
    return this.#code;
  }

  /** The phone that scanned the code adds itself. Returns why not, or null; the same once more changes nothing. */
  async add(phone: AccessPhone, proof: string): Promise<string | null> {
    const known = this.#phones.find((each) => each.id === phone.id);
    if (known !== undefined && same(proof, await phoneAddProof(sha256, known.key, phone)))
      return null;
    const code = this.#code;
    if (code === null || this.#now() >= code.until)
      return "the code on the computer has expired. Show a new one there and scan it";
    if (!same(proof, await phoneAddProof(sha256, code.key, phone)))
      return "this is not the code that the computer shows now. Scan it again";
    const others = this.#phones.filter((each) => each.id !== phone.id);
    if (others.length >= PHONES_MAX)
      return `${PHONES_MAX} devices have been added to it, which is the limit. Remove one in Agent access on the computer`;
    // Two phones that scanned the same code: the first one has it.
    if (this.#code !== code) return "another device used this code. Show a new one and scan it";
    this.#code = null;
    await this.#save([
      ...others,
      { ...phone, key: code.key, addedAt: new Date(this.#now()).toISOString() },
    ]);
    return null;
  }

  /** Takes a phone off, with the numbers it has; whether it was there. */
  async remove(id: string): Promise<boolean> {
    for (const [number, { phone }] of this.#numbers) if (phone === id) this.#numbers.delete(number);
    const left = this.#phones.filter((each) => each.id !== id);
    if (left.length === this.#phones.length) return false;
    await this.#save(left);
    return true;
  }

  /** A number for one allowance of this phone, or null for a phone that is not one of these. */
  number(phone: string): string | null {
    if (!this.#phones.some((each) => each.id === phone)) return null;
    const now = this.#now();
    for (const [number, { until }] of this.#numbers)
      if (now >= until || this.#numbers.size >= NUMBERS_MAX) this.#numbers.delete(number);
    const number = made();
    this.#numbers.set(number, { phone, until: now + PHONE_NUMBER_MS });
    return number;
  }

  /**
   * Whether this phone's person allowed exactly this: the phone's name when they did, else why not. Its number is used
   * up either way.
   */
  async allowed(
    allowance: PhoneAllowance,
    proof: string,
  ): Promise<{ readonly name: string } | { readonly problem: string }> {
    const given = this.#numbers.get(allowance.number);
    this.#numbers.delete(allowance.number);
    const phone = this.#phones.find((each) => each.id === allowance.phone);
    if (phone === undefined)
      return { problem: "this device was removed on the computer. Add it again there" };
    if (given === undefined || given.phone !== phone.id || this.#now() >= given.until)
      return { problem: "it took too long, or it was sent twice. Try again" };
    return same(proof, await phoneAllowProof(sha256, phone.key, allowance))
      ? { name: phone.name }
      : {
          problem:
            "the signature of this device is not right. Add the device again on the computer",
        };
  }

  async #save(phones: readonly KeptPhone[]): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify({ version: 1, phones })}\n`, { mode: 0o600 });
    await rename(temporary, this.#file);
    this.#phones = phones;
  }
}

/** What the password dialog says before a code is shown. `whose`: the agents it is about, as the other dialogs name them. */
export const phoneText = (whose: string): string =>
  [
    "An iPhone or iPad that scans the next code can allow the following on this computer with Face ID, until you remove it in Agent access:",
    `• ${whose} run commands as the agent account, for up to 8 hours at a time`,
    "• They read and change folders in your home folder, except where secrets are kept",
    "It can never allow sudo, and nothing while the screen is locked.",
  ].join("\n");
