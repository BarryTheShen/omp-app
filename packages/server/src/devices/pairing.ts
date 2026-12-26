/**
 * Pairing in progress, in memory only: the requests waiting for a paired device to allow them, and the one-time code.
 * Nothing here outlives the server: a device that was asking asks again.
 *
 * A request has a secret only the asking device knows (it collects the key with it) and 6 digits both devices show, so
 * the person allowing it can tell it is theirs. A one-time code is 8 letters and digits; one works at a time, once,
 * for 10 minutes and 5 wrong entries from an address. What a device may do is counted by the address it comes from, so a
 * stranger who asks without end keeps nobody else from pairing.
 */
import { randomUUID } from "node:crypto";
import {
  type AskedFrom,
  type DeviceKind,
  normalizePairingCode,
  PAIRING_CODE_MS,
  PAIRING_CODE_TRIES,
  PAIRING_REQUEST_MS,
  type PairingAsked,
  type PairingRequest,
} from "@omp-app/contracts";
import type { Framing } from "./framing";

/** At most this many requests wait at once, from one address and from all; more are refused until one ends. */
export const WAITING_REQUESTS_MAX = 3;
export const WAITING_REQUESTS_ALL_MAX = 20;
/** An address turned down this often within the time asks again once that is over: a person's own slip costs one. */
export const DENIED_MAX = 2;
export const DENIED_MS = 5 * 60_000;
/** Wrong entries from every address together that end a code: far too few to find one of 32^8. */
const CODE_TRIES_ALL = 50;
/** The one-time code's letters: no I, O, 0 or 1, which read alike. 32 of them, so each takes 5 random bits. */
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

interface Ask {
  readonly id: string;
  readonly secret: string;
  readonly name: string;
  readonly kind: DeviceKind;
  /** Whether the asking page runs in a panel inside another app, and which. */
  readonly framing: Framing;
  readonly code: string;
  /** The address it came from, as `callerOf` gives it. */
  readonly from: string;
  readonly origin: AskOrigin;
  readonly requestedAt: number;
  readonly expiresAt: number;
  state: "waiting" | "allowed" | "denied";
  allowedBy: string | null;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Where a request came from, as a person is told it (`AskedFrom`). */
export type AskOrigin = Pick<AskedFrom, "place" | "machine">;

interface OneTimeCode {
  readonly code: string;
  readonly by: string | null;
  readonly expiresAt: number;
  /** The wrong entries so far, by address. */
  readonly wrong: Map<string, number>;
  wrongInAll: number;
}

export type ClaimResult =
  | { readonly status: "waiting" }
  | {
      readonly status: "allowed";
      readonly name: string;
      readonly kind: DeviceKind;
      readonly framing: Framing;
      /** The device it was allowed on; null for the server's own page. */
      readonly by: string | null;
    }
  | { readonly status: "denied" }
  | { readonly status: "expired" };

export type CodeResult =
  /** `by`: the device the code was made on; null for the server's own page, or a command there. */
  | { readonly status: "ok"; readonly by: string | null }
  | { readonly status: "wrong"; readonly triesLeft: number }
  | { readonly status: "expired" };

export interface PairingDeskOptions {
  readonly now?: () => number;
  readonly randomBytes?: (count: number) => Uint8Array;
  /** The name of a device that paired from the app at an origin before; null when none did. */
  readonly framedBefore?: (framedBy: string) => string | null;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.byteLength === right.byteLength && crypto.timingSafeEqual(left, right);
}

/** Control characters and those that turn text round: a device's name is shown to whoever allows it, as one plain line. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
const UNSHOWN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g;
export const plainName = (name: string): string =>
  name.replace(UNSHOWN, " ").replace(/\s+/g, " ").trim() || "A device";

export class PairingDesk {
  readonly #asks = new Map<string, Ask>();
  readonly #bySecret = new Map<string, Ask>();
  readonly #listeners = new Set<() => void>();
  readonly #given = new Map<string, Promise<unknown>>();
  /** When the last requests of an address were turned down. */
  readonly #denied = new Map<string, readonly number[]>();
  readonly #now: () => number;
  readonly #randomBytes: (count: number) => Uint8Array;
  readonly #framedBefore: (framedBy: string) => string | null;
  #code: OneTimeCode | undefined;

  constructor(options: PairingDeskOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#framedBefore = options.framedBefore ?? (() => null);
    this.#randomBytes =
      options.randomBytes ?? ((count) => crypto.getRandomValues(new Uint8Array(count)));
  }

  /**
   * A device asks to pair, from a panel inside another app when `framing` says so; "busy" while as many requests wait as
   * are allowed, "denied" for a while once requests from there were turned down (`DENIED_MAX`).
   */
  ask(
    name: string,
    kind: DeviceKind,
    framing: Framing = {},
    from = "",
    origin: AskOrigin = { place: "unknown", machine: null },
  ): PairingAsked | "busy" | "denied" {
    this.#prune();
    const now = this.#now();
    if ((this.#denied.get(from)?.length ?? 0) >= DENIED_MAX) return "denied";
    const waiting = [...this.#asks.values()].filter((ask) => ask.state === "waiting");
    if (
      waiting.length >= WAITING_REQUESTS_ALL_MAX ||
      waiting.filter((ask) => ask.from === from).length >= WAITING_REQUESTS_MAX
    )
      return "busy";
    const digits = Buffer.from(this.#randomBytes(4)).readUInt32BE(0) % 1_000_000;
    const ask: Ask = {
      id: randomUUID(),
      secret: Buffer.from(this.#randomBytes(32)).toString("base64url"),
      name: plainName(name),
      kind,
      framing,
      code: String(digits).padStart(6, "0"),
      from,
      origin,
      requestedAt: now,
      expiresAt: now + PAIRING_REQUEST_MS,
      state: "waiting",
      allowedBy: null,
      timer: undefined,
    };
    // A request that ends unanswered leaves the paired devices' lists by itself.
    ask.timer = setTimeout(() => this.#end(ask), PAIRING_REQUEST_MS);
    ask.timer.unref?.();
    this.#asks.set(ask.id, ask);
    this.#bySecret.set(ask.secret, ask);
    this.#changed();
    return {
      requestId: ask.secret,
      code: ask.code,
      expiresAt: new Date(ask.expiresAt).toISOString(),
    };
  }

  /**
   * Where the asking device's request stands. An allowed one says so until the request's time is over, as an answer may be
   * lost with the line and the device then asks again; a denied one says so once.
   */
  claim(secret: string): ClaimResult {
    this.#prune();
    const ask = this.#bySecret.get(secret);
    if (ask === undefined) return { status: "expired" };
    if (ask.state === "waiting") return { status: "waiting" };
    if (ask.state === "allowed")
      return {
        status: "allowed",
        name: ask.name,
        kind: ask.kind,
        framing: ask.framing,
        by: ask.allowedBy,
      };
    this.#end(ask);
    return { status: "denied" };
  }

  /**
   * What a request or an entered code gave, the same again when the device asks again within the time of a request: before,
   * a device whose answer was lost could not pair, and one nobody used stood in the list.
   */
  given<T>(key: string, make: () => Promise<T>): Promise<T> {
    const before = this.#given.get(key) as Promise<T> | undefined;
    if (before !== undefined) return before;
    const made = make();
    this.#given.set(key, made);
    made.catch(() => this.#given.delete(key));
    setTimeout(() => this.#given.delete(key), PAIRING_REQUEST_MS).unref();
    return made;
  }
  /** Whether that is known already. */
  has(key: string): boolean {
    return this.#given.has(key);
  }

  /** The device `by` allows a request (null: the server's own page); false when it has ended or was answered. */
  allow(id: string, by: string | null = null): boolean {
    return this.#answer(id, "allowed", by);
  }

  /** A paired device turns a request down; false when it has ended or was answered. */
  deny(id: string): boolean {
    return this.#answer(id, "denied", null);
  }

  /** The requests waiting for an answer, oldest first. */
  waiting(): PairingRequest[] {
    const now = this.#now();
    return [...this.#asks.values()]
      .filter((ask) => ask.state === "waiting" && ask.expiresAt > now)
      .sort((a, b) => a.requestedAt - b.requestedAt)
      .map((ask) => ({
        id: ask.id,
        name: ask.name,
        kind: ask.kind,
        code: ask.code,
        requestedAt: new Date(ask.requestedAt).toISOString(),
        expiresAt: new Date(ask.expiresAt).toISOString(),
        ...ask.framing,
        // Known only for an app whose origin is known: an app that did not say who it is matches none.
        ...(ask.framing.framedBy === undefined
          ? {}
          : { framedBefore: this.#framedBefore(ask.framing.framedBy) }),
      }));
  }

  /** Where each waiting request came from. */
  askedFrom(): AskedFrom[] {
    return this.waiting().flatMap(({ id }) => {
      const origin = this.#asks.get(id)?.origin;
      return origin === undefined ? [] : [{ id, ...origin }];
    });
  }

  /** A new one-time code, made on the device `by` (null: the server's own page, or a command there); the one before ends. */
  newCode(by: string | null = null): { readonly code: string; readonly expiresAt: number } {
    const code = Array.from(this.#randomBytes(8), (byte) => CODE_LETTERS[byte & 31]).join("");
    this.#code = {
      code,
      by,
      expiresAt: this.#now() + PAIRING_CODE_MS,
      wrong: new Map(),
      wrongInAll: 0,
    };
    return { code, expiresAt: this.#code.expiresAt };
  }

  /**
   * A device was removed: what it may have left for its own way back ends too, a code it made and a request it allowed that
   * has not been collected yet. A device that still waits asks again, and the person makes another code.
   */
  revoke(): void {
    this.#code = undefined;
    for (const ask of [...this.#asks.values()]) if (ask.state === "allowed") this.#end(ask);
  }

  /**
   * A code typed on a new device: right once (`spend` false only asks whether it is right); wrong ones use up the tries of
   * the address they come from, and that one's alone.
   */
  enterCode(typed: string, spend = true, from = ""): CodeResult {
    const current = this.#code;
    if (current === undefined || current.expiresAt <= this.#now()) {
      this.#code = undefined;
      return { status: "expired" };
    }
    const wrong = current.wrong.get(from) ?? 0;
    if (wrong >= PAIRING_CODE_TRIES) return { status: "expired" };
    if (constantTimeEqual(normalizePairingCode(typed), current.code)) {
      if (spend) this.#code = undefined;
      return { status: "ok", by: current.by };
    }
    current.wrong.set(from, wrong + 1);
    current.wrongInAll += 1;
    if (current.wrongInAll >= CODE_TRIES_ALL) this.#code = undefined;
    return { status: "wrong", triesLeft: PAIRING_CODE_TRIES - wrong - 1 };
  }

  /** Hears every change to the waiting requests; the returned function stops it. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Ends every request (the server stops). */
  dispose(): void {
    for (const ask of [...this.#asks.values()]) this.#end(ask, false);
  }

  #answer(id: string, state: "allowed" | "denied", by: string | null): boolean {
    this.#prune();
    const ask = this.#asks.get(id);
    if (ask === undefined || ask.state !== "waiting") return false;
    ask.state = state;
    ask.allowedBy = by;
    if (state === "denied") {
      const denied = [...(this.#denied.get(ask.from) ?? []), this.#now()];
      this.#denied.set(ask.from, denied);
      // Turned down as often as it may be, an address has nothing left waiting. Not before: two of a person's own devices
      // behind one relay ask from one address, and each stands at its own buttons.
      if (denied.length >= DENIED_MAX)
        for (const other of this.#asks.values())
          if (other.from === ask.from && other.state === "waiting") other.state = "denied";
    }
    this.#changed();
    return true;
  }

  #prune(): void {
    const now = this.#now();
    for (const ask of [...this.#asks.values()]) if (ask.expiresAt <= now) this.#end(ask);
    for (const [from, times] of this.#denied) {
      const lately = times.filter((at) => at > now - DENIED_MS);
      if (lately.length === 0) this.#denied.delete(from);
      else this.#denied.set(from, lately);
    }
  }

  #end(ask: Ask, tell = true): void {
    if (ask.timer !== undefined) clearTimeout(ask.timer);
    const had = this.#asks.delete(ask.id);
    this.#bySecret.delete(ask.secret);
    if (had && tell && ask.state === "waiting") this.#changed();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
