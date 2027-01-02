/**
 * The person's phones that may allow a chat's job in place of the password (`access-phone.ts` of the contracts). After
 * the password this guard makes a secret and shows it once, as a code for the phone's camera; the phone that read it adds
 * the public half of a key of its own. What it allows is signed with that key, over a number given out here for that one
 * allowance. Kept in the state folder (`phones.json`): nobody can allow anything with what stands there.
 */
import {
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AccessPhone,
  PHONE_CODE_MS,
  PHONE_NUMBER_MS,
  PHONE_SECRET_BYTES,
  PHONES_MAX,
  type PhoneAllowance,
  PhoneText,
  phoneAddProof,
  phoneAllowText,
  type Sha256,
} from "@omp-app/contracts";
import { z } from "zod";

const KeptPhone = AccessPhone.extend({ key: PhoneText, addedAt: z.string() }).strict();
type KeptPhone = z.infer<typeof KeptPhone>;
const PhonesFile = z.strictObject({ version: z.literal(1), phones: z.array(KeptPhone) });

/** A phone as the person is shown it. */
export type ListedPhone = Omit<KeptPhone, "key">;
/** A phone as it adds itself. */
export type NewPhone = Omit<KeptPhone, "addedAt">;

/** The most numbers that wait to be used at a time; the oldest goes first. */
const NUMBERS_MAX = 20;

const sha256: Sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());
const made = (): string => randomBytes(PHONE_SECRET_BYTES).toString("base64url");
/** Compared in the same time wherever they differ. */
const same = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Whether the phone with this public key signed this text. */
function signed(key: string, text: string, signature: string): boolean {
  try {
    const jwk = { kty: "OKP", crv: "Ed25519", x: key };
    const publicKey = createPublicKey({ key: jwk, format: "jwk" });
    return verify(null, Buffer.from(text), publicKey, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

export class Phones {
  readonly #file: string;
  readonly #now: () => number;
  #phones: readonly KeptPhone[] = [];
  #writing: Promise<unknown> = Promise.resolve();
  /** The code that is shown now; gone once a phone used it. */
  #code: { readonly secret: string; readonly until: number } | null = null;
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

  has(id: string): boolean {
    return this.#phones.some((each) => each.id === id);
  }

  /** A secret for the next phone, in place of one shown before. Only after the person's password. */
  show(): { readonly secret: string; readonly until: number } {
    this.#code = { secret: made(), until: this.#now() + PHONE_CODE_MS };
    return this.#code;
  }

  /** The phone that scanned the code adds itself; the same once more, when its answer was lost, changes nothing. */
  async add(
    phone: NewPhone,
    proof: string,
  ): Promise<"added" | "known" | { readonly problem: string }> {
    const no = (problem: string) => ({ problem });
    const { id, name, key } = phone;
    if (this.#phones.some((each) => each.id === id && each.name === name && each.key === key))
      return "known";
    const code = this.#code;
    if (code === null || this.#now() >= code.until)
      return no("the code on the computer has expired. Show a new one there and scan it");
    if (!same(proof, await phoneAddProof(sha256, code.secret, phone)))
      return no("this is not the code that the computer shows now. Scan it again");
    const others = this.#phones.filter((each) => each.id !== id);
    if (others.length >= PHONES_MAX)
      return no(
        `${PHONES_MAX} devices have been added to it, which is the limit. Remove one in Agent access on the computer`,
      );
    // Two phones that scanned the same code: the first one has it.
    if (this.#code !== code) return no("another device used this code. Show a new one and scan it");
    this.#code = null;
    const before = this.#phones;
    this.#phones = [...others, { ...phone, addedAt: new Date(this.#now()).toISOString() }];
    try {
      await this.#save();
      return "added";
    } catch {
      // One that a restart would forget is not added. (The one of before, which it took the place of, is there again.)
      this.#phones = [
        ...this.#phones.filter((each) => each.id !== id),
        ...before.filter((each) => each.id === id),
      ];
      return no("it could not be saved on the computer. Check its free disk space and try again");
    }
  }

  /**
   * Takes a phone off, with the numbers it has: from here on it allows nothing. Answers whether it was there; rejects
   * when the file could not be written, as it is then there again after a restart.
   */
  async remove(id: string): Promise<boolean> {
    for (const [number, { phone }] of this.#numbers) if (phone === id) this.#numbers.delete(number);
    if (!this.has(id)) return false;
    this.#phones = this.#phones.filter((each) => each.id !== id);
    await this.#save();
    return true;
  }

  /** A number for one allowance of this phone, or null for a phone that is not one of these. */
  number(phone: string): string | null {
    if (!this.has(phone)) return null;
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
  allowed(
    allowance: PhoneAllowance,
    signature: string,
  ): { readonly name: string } | { readonly problem: string } {
    const given = this.#numbers.get(allowance.number);
    this.#numbers.delete(allowance.number);
    const phone = this.#phones.find((each) => each.id === allowance.phone);
    if (phone === undefined) return { problem: REMOVED };
    if (given === undefined || given.phone !== phone.id || this.#now() >= given.until)
      return { problem: "it took too long, or it was sent twice. Try again" };
    return signed(phone.key, phoneAllowText(allowance), signature)
      ? { name: phone.name }
      : {
          problem:
            "the signature of this device is not right. Add the device again on the computer",
        };
  }

  /** Writes the list as it is then, one writing after another, so that it is there after a power cut too. */
  #save(): Promise<void> {
    const written = this.#writing.then(() => this.#write());
    this.#writing = written.catch(() => undefined);
    return written;
  }

  async #write(): Promise<void> {
    const folder = dirname(this.#file);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(`${JSON.stringify({ version: 1, phones: this.#phones })}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, this.#file);
    const held = await open(folder, "r");
    await held.sync().finally(() => held.close());
  }
}

/** What a phone hears that is none of these any more. */
export const REMOVED = "this device was removed on the computer. Add it again there";

/** What the password dialog says before a code is shown. `whose`: the agents it is about, as the other dialogs name them. */
export const phoneText = (whose: string): string =>
  [
    "An iPhone or iPad that scans the next code can allow the following on this computer with Face ID, until you remove it in Agent access:",
    `• ${whose} run commands as the agent account, for up to 8 hours at a time`,
    "• They read and change folders in your home folder, except where secrets are kept",
    "It can never allow sudo, and nothing while the screen is locked.",
  ].join("\n");
