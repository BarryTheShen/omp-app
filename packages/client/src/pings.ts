import { noteStep } from "./recorder";

/**
 * Pings beside the app's own link, to tell a slow network from an app in its own way (the owner, Dec 22: "see if its
 * server design issue or just pure network issue"). A call that waits while a ping beside it comes straight back waited
 * for the server, or for data ahead of it on the one link; one whose ping waits too, waited for the network. They go into
 * the recording (`recorder.ts`): one every 30 s while the app is used, and one every 2 s while a call waits.
 */
const EVERY_MS = 30_000;
const WHILE_WAITING_EVERY_MS = 2_000;
/** A call waiting this long is worth a ping; one waiting far longer waits by design (a shell command, a compaction). */
const WAITED_MS = 700;
const BY_DESIGN_MS = 30_000;
/** No answer this long: lost. */
const LOST_MS = 10_000;

export class Pings {
  readonly #ping: (signal: AbortSignal) => Promise<unknown>;
  readonly #waits: () => Iterable<number>;
  #sentAt = Number.NEGATIVE_INFINITY;
  #out = false;

  /** `ping` asks the server something tiny beside the link; `waits`: how long each call without its answer has waited. */
  constructor(ping: (signal: AbortSignal) => Promise<unknown>, waits: () => Iterable<number>) {
    this.#ping = ping;
    this.#waits = waits;
  }

  /** When the ping still without an answer went out, by `performance.now()`; undefined with none out. */
  get outSince(): number | undefined {
    return this.#out ? this.#sentAt : undefined;
  }

  /** The app is in use at `now` (its clock tick): a ping goes out when one is due. */
  tick(now: number): void {
    if (this.#out) return;
    const since = now - this.#sentAt;
    if (since < WHILE_WAITING_EVERY_MS || (since < EVERY_MS && !this.#waiting())) return;
    this.#sentAt = now;
    this.#out = true;
    const done = (what: string) => () => {
      this.#out = false;
      noteStep(what, { took: performance.now() - now }, now);
    };
    this.#ping(AbortSignal.timeout(LOST_MS)).then(done("ping"), done("ping lost"));
  }

  #waiting(): boolean {
    for (const ms of this.#waits()) if (ms >= WAITED_MS && ms <= BY_DESIGN_MS) return true;
    return false;
  }
}
