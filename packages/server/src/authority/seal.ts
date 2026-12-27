/**
 * The server's seal on what the user wrote (`<app data>/seal/seal.json`, owner-only): a line that a program put into the
 * app's files has none, so it is never passed on as the user's own words (`quotes.ts`).
 *
 * The key that signs lies on the disk only locked, once for each of the user's devices that counts, under a key made from
 * that device's own. The server sees a device's key as it signs in and never keeps it, so the seal opens when a device of
 * the user's connects, and no program on this computer opens it alone. The half that checks lies open.
 */
import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { deviceKeyHash } from "../devices/store";
import type { Logger } from "../logging";
import { readKept, writeKept } from "../modules/A1/fs";

const CIPHER = "aes-256-gcm";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** A device, by its id and the hash of its key: another key under the same id is another device. */
const KnownDevice = z.object({ id: z.string().min(1), keyHash: z.string() });
export type KnownDevice = z.infer<typeof KnownDevice>;

const SealFile = z.object({
  version: z.literal(1),
  /** The half that checks (Ed25519, base64url). */
  checks: z.string(),
  /** The devices that count since the seal was made, before each has its lock; signed, so none is added by hand. */
  first: z.object({ devices: z.array(KnownDevice), signature: z.string() }),
  /** The key that signs, locked for each device that counts. */
  locks: z.record(z.string(), z.string()),
});
type SealFile = z.infer<typeof SealFile>;

export interface SealOptions {
  readonly appDataDir: string;
  /** The devices that are paired now. */
  readonly devices: () => readonly KnownDevice[];
  readonly logger?: Logger;
}

const publicKey = (x: string): KeyObject =>
  createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
const privateKey = (d: string, x: string): KeyObject =>
  createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", d, x }, format: "jwk" });

const firstText = (devices: readonly KnownDevice[]): string =>
  JSON.stringify(["first devices", ...devices.map(({ id, keyHash }) => [id, keyHash])]);

function locked(secret: string, key: Buffer): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(CIPHER, key, nonce);
  const box = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), box]).toString("base64url");
}

/** What a lock holds; null when it was made with another key, or was changed. */
function opened(lock: string, key: Buffer): string | null {
  const bytes = Buffer.from(lock, "base64url");
  try {
    const decipher = createDecipheriv(CIPHER, key, bytes.subarray(0, NONCE_BYTES));
    decipher.setAuthTag(bytes.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    const box = bytes.subarray(NONCE_BYTES + TAG_BYTES);
    return Buffer.concat([decipher.update(box), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** A device that signed in: the hash of its key, and the key its lock is made with, neither of which signs it in. */
interface SignedIn {
  readonly keyHash: string;
  readonly lockKey: Buffer;
}

export class Seal {
  readonly #path: string;
  readonly #devices: () => readonly KnownDevice[];
  readonly #logger: Logger | undefined;
  /** Null until a device is paired: before that nothing is sealed. */
  #file: SealFile | null = null;
  #checks: KeyObject | null = null;
  /** The half that signs; null until a device that counts has signed in. */
  #signs: { readonly key: KeyObject; readonly secret: string } | null = null;
  readonly #signedIn = new Map<string, SignedIn>();
  readonly #counting = new Set<string>();
  /** What waits for the seal to open. */
  #waiting: (() => void)[] = [];
  /** Whether this start of the server made the seal. */
  #isNew = false;
  readonly #whenNew = new Set<() => void>();
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(options: SealOptions) {
    this.#path = join(options.appDataDir, "seal", "seal.json");
    this.#devices = options.devices;
    this.#logger = options.logger;
  }

  /** The seal as its file has it; a new one when there is none that a device could open. */
  static async open(options: SealOptions): Promise<Seal> {
    const seal = new Seal(options);
    const kept = await readKept(seal.#path, null, (saved) => SealFile.parse(saved)).catch(
      () => null,
    );
    // One without a lock was open only in the server's memory: it ended before a device signed in.
    if (kept !== null && Object.keys(kept.locks).length > 0 && seal.#take(kept)) return seal;
    const devices = options.devices();
    if (devices.length > 0) await seal.#renew(devices);
    return seal;
  }

  /**
   * Runs `work`, which seals what stands in the threads as it is found, each time the seal is made anew: what the one
   * before sealed counts for nothing any more. At once when this start of the server made it.
   */
  whenNew(work: () => void): void {
    this.#whenNew.add(work);
    if (this.#isNew) work();
  }

  /** What the apps remember this seal by: another one than they know tells that it was made anew. */
  get mark(): string | null {
    return this.#file?.checks ?? null;
  }

  /**
   * Whether what comes over this device is the user's word; null is a page opened on the server's own computer, which is
   * all there is while no device is paired.
   */
  counts(deviceId: string | null): boolean {
    return deviceId === null ? this.#devices().length === 0 : this.#counting.has(deviceId);
  }

  /** Whether a device counts once it signs in, for the list of devices. */
  knows(deviceId: string): boolean {
    const file = this.#file;
    return (
      file !== null &&
      this.#devices().some(({ id }) => id === deviceId) &&
      (file.locks[deviceId] !== undefined || file.first.devices.some(({ id }) => id === deviceId))
    );
  }

  /** A device signed in with its key: it counts when the seal knows it, and then opens the seal. */
  signedIn(deviceId: string, deviceKey: string): void {
    const keyHash = deviceKeyHash(deviceKey);
    if (this.#signedIn.get(deviceId)?.keyHash === keyHash) return;
    const lockKey = Buffer.from(hkdfSync("sha256", deviceKey, "omp-app seal", deviceId, 32));
    const device = { keyHash, lockKey };
    this.#signedIn.set(deviceId, device);
    this.#admit(deviceId, device);
  }

  /** A device was just paired, let in over the device `by`; null: over the server's own page, or by a command there. */
  async paired(deviceId: string, deviceKey: string, by: string | null): Promise<void> {
    this.signedIn(deviceId, deviceKey);
    const counting = this.#devices().filter(({ id }) => this.knows(id));
    if (counting.length === 0 || (by !== null && this.counts(by))) await this.letIn(deviceId);
  }

  /**
   * A device counts from now on: one that counts let it in, or said it is the user's; or there is none left that does.
   * False when that cannot be yet: it has not signed in since the server started, or no device that counts has.
   */
  async letIn(deviceId: string): Promise<boolean> {
    const device = this.#signedIn.get(deviceId);
    const devices = this.#devices();
    if (device === undefined || !devices.some(({ id }) => id === deviceId)) return false;
    if (!devices.some(({ id }) => this.knows(id))) {
      await this.#renew([{ id: deviceId, keyHash: device.keyHash }]);
      this.#admit(deviceId, device);
      return true;
    }
    if (this.#signs === null) return false;
    this.#counting.add(deviceId);
    this.#lockCounting();
    return true;
  }

  /** The device was removed: its lock is taken off. */
  removed(deviceId: string): void {
    this.#signedIn.delete(deviceId);
    this.#counting.delete(deviceId);
    const file = this.#file;
    if (file?.locks[deviceId] === undefined) return;
    const { [deviceId]: _, ...locks } = file.locks;
    this.#file = { ...file, locks };
    this.#save();
  }

  /** Runs `work`, which signs, as soon as the seal is open. */
  whenOpen(work: () => void): void {
    if (this.#signs === null) this.#waiting.push(work);
    else work();
  }

  /** The seal on `text`; throws while it is closed (`whenOpen`). */
  sign(text: string): string {
    // A device from before the update that is the first to connect after a restart: it has no lock of the seal's yet.
    if (this.#signs === null)
      throw new Error(
        "Open the app once on another of your devices, one you have used since the last update. Then try again.",
      );
    return sign(null, Buffer.from(text), this.#signs.key).toString("base64url");
  }

  /** Whether `signature` is this seal's on exactly that text. */
  holds(text: string, signature: string): boolean {
    return (
      this.#checks !== null &&
      verify(null, Buffer.from(text), this.#checks, Buffer.from(signature, "base64url"))
    );
  }

  /** Settles once all is written. */
  settled(): Promise<unknown> {
    return this.#writing;
  }

  #admit(deviceId: string, { keyHash, lockKey }: SignedIn): void {
    const file = this.#file;
    if (file === null) return;
    const lock = file.locks[deviceId];
    if (lock !== undefined) {
      const secret = opened(lock, lockKey);
      if (secret === null || !this.#opens(secret, file)) return;
    } else if (!file.first.devices.some((each) => each.id === deviceId && each.keyHash === keyHash))
      return;
    this.#counting.add(deviceId);
    this.#lockCounting();
    if (this.#signs === null) return;
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const work of waiting) work();
  }

  /** Takes a kept seal; false for one whose first devices were changed by hand. */
  #take(file: SealFile): boolean {
    try {
      this.#checks = publicKey(file.checks);
      if (this.holds(firstText(file.first.devices), file.first.signature)) {
        this.#file = file;
        return true;
      }
    } catch {
      // Its key is none.
    }
    this.#logger?.warn("seal.damaged", { path: this.#path });
    return false;
  }

  /** A new seal, open from the start: `devices` count, each getting its lock as it signs in. */
  async #renew(devices: readonly KnownDevice[]): Promise<void> {
    const { d, x } = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
    if (d === undefined || x === undefined) throw new Error("No key was made.");
    this.#signs = { key: privateKey(d, x), secret: d };
    this.#checks = publicKey(x);
    this.#counting.clear();
    const signature = this.sign(firstText(devices));
    this.#file = { version: 1, checks: x, first: { devices: [...devices], signature }, locks: {} };
    this.#logger?.info("seal.made", { devices: devices.length });
    this.#save();
    await this.#writing;
    this.#isNew = true;
    for (const work of this.#whenNew) work();
  }

  /** Whether `secret` is the half that signs for this seal: a lock put there by hand holds another. */
  #opens(secret: string, file: SealFile): boolean {
    if (this.#signs !== null) return this.#signs.secret === secret;
    try {
      const key = privateKey(secret, file.checks);
      const probe = "omp-app";
      if (!this.holds(probe, sign(null, Buffer.from(probe), key).toString("base64url")))
        return false;
      this.#signs = { key, secret };
      return true;
    } catch {
      return false;
    }
  }

  /** Each device that counts and signed in gets its lock. */
  #lockCounting(): void {
    const file = this.#file;
    if (file === null || this.#signs === null) return;
    const locks = { ...file.locks };
    for (const id of this.#counting) {
      const device = this.#signedIn.get(id);
      if (device !== undefined) locks[id] ??= locked(this.#signs.secret, device.lockKey);
    }
    if (Object.keys(locks).length === Object.keys(file.locks).length) return;
    this.#file = { ...file, locks };
    this.#save();
  }

  #save(): void {
    const saved = this.#file;
    if (saved === null) return;
    this.#writing = this.#writing
      .then(() => writeKept(this.#path, saved))
      .catch((error: unknown) => {
        this.#logger?.warn("seal.save_failed", {
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }
}
