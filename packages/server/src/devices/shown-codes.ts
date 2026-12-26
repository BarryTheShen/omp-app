/**
 * Codes that a paired device's screen shows for a new device to scan (`showCode`), in memory only.
 *
 * A scan only asks: the key waits until the screen that shows the code allows the request, and nobody else can, as only
 * that screen knows the code's `id`. A code works for one device, for two minutes, and only while its screen goes on
 * asking how it stands; a second device scanning it ends it for both. The server is never sent the secret, only proofs of
 * it (`scan-code.ts`), and answers with its own; the key goes to whoever holds the bytes whose hash came with the scan.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  type DeviceKind,
  PAIRING_REQUEST_MS,
  type PairingScanned,
  SCAN_SECRET_BYTES,
  type ScanProofs,
  SHOWN_CODE_MS,
  type ShownCode,
  type ShownCodeState,
  scanLink,
  scanProofs,
  toBase64Url,
} from "@omp-app/contracts";
import type { Framing } from "./framing";
import { type ClaimResult, constantTimeEqual, plainName } from "./pairing";

/** A screen that did not ask for this long has closed, or its line is down: its code ends. */
export const SHOWN_CODE_QUIET_MS = 15_000;
/** At most this many screens show a code at once; the oldest makes room. */
const SHOWN_MAX = 8;
const SWEEP_MS = 5_000;

/** Who scanned a code, and from where. */
export interface Scanner {
  /** The hash of the bytes it keeps to itself. */
  readonly by: string;
  readonly name: string;
  readonly kind: DeviceKind;
  readonly framing: Framing;
  readonly machine: string | null;
}

interface Request extends Scanner {
  readonly id: string;
  /** What the device names its request with, beside its own bytes. */
  readonly secret: string;
  readonly number: string;
  readonly expiresAt: number;
  state: "waiting" | "allowed" | "denied" | "twice" | "over";
  allowedBy: string | null;
}

interface Shown {
  readonly id: string;
  /** The code's name for a scanning device. */
  readonly scan: string;
  readonly proofs: ScanProofs;
  readonly host: string;
  readonly expiresAt: number;
  askedAt: number;
  request: Request | null;
  /** No longer usable; the screen still hears why. */
  ended: "twice" | "over" | null;
}

export interface ShownCodesOptions {
  readonly now?: () => number;
  readonly randomBytes?: (count: number) => Uint8Array;
}

const sha256 = (bytes: Uint8Array): Uint8Array => createHash("sha256").update(bytes).digest();

export class ShownCodes {
  readonly #shown = new Map<string, Shown>();
  readonly #requests = new Map<string, Request>();
  readonly #now: () => number;
  readonly #randomBytes: (count: number) => Uint8Array;
  #sweep: ReturnType<typeof setInterval> | undefined;

  constructor(options: ShownCodesOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#randomBytes =
      options.randomBytes ?? ((count) => crypto.getRandomValues(new Uint8Array(count)));
  }

  /** A new code for a screen to show; `address` is what the new device opens. */
  async show(address: string): Promise<ShownCode> {
    this.#prune();
    const now = this.#now();
    const secret = toBase64Url(this.#randomBytes(SCAN_SECRET_BYTES));
    const proofs = scanProofs(sha256, secret);
    const shown: Shown = {
      id: toBase64Url(this.#randomBytes(SCAN_SECRET_BYTES)),
      scan: await proofs.id(),
      proofs,
      host: new URL(address).host,
      expiresAt: now + SHOWN_CODE_MS,
      askedAt: now,
      request: null,
      ended: null,
    };
    this.#shown.set(shown.id, shown);
    for (const { id } of this.#shown.values()) {
      if (this.#shown.size <= SHOWN_MAX) break;
      this.hide(id);
    }
    // Codes end on their own time also when nobody asks any more.
    this.#sweep ??= setInterval(() => this.#prune(), SWEEP_MS);
    this.#sweep.unref?.();
    return {
      id: shown.id,
      link: scanLink(address, secret),
      expiresAt: new Date(shown.expiresAt).toISOString(),
    };
  }

  /** How the code of a screen stands; asking keeps it alive. */
  state(id: string): ShownCodeState {
    const shown = this.#shown.get(id);
    if (shown !== undefined) shown.askedAt = this.#now();
    this.#prune();
    if (shown === undefined) return { state: "over" };
    const { request } = shown;
    if (shown.ended === "twice") return { state: "twice" };
    if (request === null) return { state: shown.ended === null ? "shown" : "over" };
    if (request.state === "allowed" || request.state === "denied")
      return { state: request.state, name: request.name };
    if (request.state !== "waiting") return { state: "over" };
    const { id: requestId, name, kind, number, machine } = request;
    return { state: "asks", requestId, name, kind, number, machine };
  }

  /** The answer of the screen that shows the code, on the device `by`, to the request it was told of. */
  answer(id: string, requestId: string, allow: boolean, by: string | null = null): ShownCodeState {
    this.#prune();
    const request = this.#shown.get(id)?.request;
    if (request?.id === requestId && request.state === "waiting") {
      request.state = allow ? "allowed" : "denied";
      request.allowedBy = by;
    }
    return this.state(id);
  }

  /** The screen closed: a request it has not answered ends with its code. */
  hide(id: string): void {
    const shown = this.#shown.get(id);
    if (shown === undefined) return;
    this.#end(shown, "over");
    this.#shown.delete(id);
  }

  /** A device was removed: whichever screen it shows a code on, and whatever it allowed there, ends. */
  revoke(): void {
    for (const id of [...this.#shown.keys()]) this.hide(id);
    for (const request of this.#requests.values()) request.state = "over";
  }

  /** A device scanned a code: the first to do so asks to pair, and another ends it. */
  async scan(scan: string, proof: string, scanner: Scanner): Promise<PairingScanned> {
    this.#prune();
    const shown = [...this.#shown.values()].find((each) => each.scan === scan);
    if (shown === undefined) return { status: "expired" };
    const { proofs, host } = shown;
    if (!constantTimeEqual(await proofs.scanned(scanner.by), proof)) return { status: "expired" };
    const [number, ours] = [await proofs.number(scanner.by, host), await proofs.server(scanner.by)];
    if (shown.request === null && shown.ended === null) {
      shown.request = {
        ...scanner,
        id: randomUUID(),
        secret: toBase64Url(this.#randomBytes(32)),
        name: plainName(scanner.name),
        number,
        expiresAt: this.#now() + PAIRING_REQUEST_MS,
        state: "waiting",
        allowedBy: null,
      };
      this.#requests.set(shown.request.secret, shown.request);
    }
    const { request } = shown;
    // Allowed or turned down, a code is used up. Unanswered, nobody can tell which of the two devices is the person's.
    if (request !== null && request.by !== scanner.by && request.state === "waiting")
      this.#end(shown, "twice");
    if (shown.ended === "twice") return { status: "twice" };
    if (request === null || request.by !== scanner.by || request.state === "over")
      return { status: "expired" };
    // The same device again, whose answer was lost, has the same request.
    return {
      status: "waiting",
      requestId: request.secret,
      proof: ours,
      expiresAt: new Date(request.expiresAt).toISOString(),
    };
  }

  /** Where the request of a device stands; undefined when it is none of these. The key is for whoever holds the bytes. */
  claim(secret: string, bytes: string | undefined): ClaimResult | { status: "twice" } | undefined {
    this.#prune();
    const request = this.#requests.get(secret);
    if (request === undefined) return undefined;
    const holds =
      bytes !== undefined &&
      constantTimeEqual(toBase64Url(sha256(Buffer.from(bytes, "base64url"))), request.by);
    if (!holds || request.state === "over") return { status: "expired" };
    if (request.state !== "allowed") return { status: request.state };
    const { name, kind, framing, allowedBy } = request;
    return { status: "allowed", name, kind, framing, by: allowedBy };
  }

  #end(shown: Shown, why: "twice" | "over"): void {
    shown.ended ??= why;
    if (shown.request?.state === "waiting") shown.request.state = why;
  }

  #prune(): void {
    const now = this.#now();
    for (const shown of [...this.#shown.values()]) {
      if (now - shown.askedAt > SHOWN_CODE_QUIET_MS) this.hide(shown.id);
      // Its time is for scanning it: a device that did within it may still be answered.
      else if (shown.expiresAt <= now && shown.request === null) this.#end(shown, "over");
    }
    for (const [secret, request] of this.#requests)
      if (request.expiresAt <= now) {
        if (request.state === "waiting") request.state = "over";
        this.#requests.delete(secret);
      }
    if (this.#shown.size === 0) {
      clearInterval(this.#sweep);
      this.#sweep = undefined;
    }
  }
}
