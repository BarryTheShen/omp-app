/**
 * The network log: what each device's link did, in detail, to measure and tune the app on the owner's real links (his
 * words, 2026-12-20: "enable data collection for round trip. And just general network data for a few hours or so when
 * I'm using it ... with detailed network data and use that to optimize"). One JSON object a line, a file a day, in the
 * state folder's `netlog/` (never sent anywhere); files older than {@link KEEP_DAYS} days are removed at start.
 *
 * Lines (`ev`):
 * - `open`: a page's link opened (`id`, `client`, `device`, `deflate`: the app deflates its frames, `wsDeflate`: its
 *   WebSocket compresses them).
 * - `rtt`: one round trip of a WebSocket ping the server sent on the link (`ms`, `buffered`: bytes still queued for it).
 * - `rtt_miss`: a ping with no answer within {@link PING_LOST_MS}.
 * - `call`: one call (`kind`, `in`: request bytes, `out`/`sent`: answer bytes before and after the app's deflate,
 *   `server_ms`: from its arrival to its answer, `ok`).
 * - `close`: the link ended (`code`, `open_ms`, totals, and `kinds`: frames and bytes out by kind).
 * - `device`: what a device timed itself (its `reportTimes`: each kind's count, total and worst wait, and its sends).
 */
import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/** How often a link is pinged for its round trip. */
export const PING_EVERY_MS = 5_000;
/** A ping unanswered this long counts as lost. */
export const PING_LOST_MS = 30_000;
const KEEP_DAYS = 7;
const FLUSH_MS = 2_000;

export interface NetLogOptions {
  readonly dir: string;
  readonly now?: () => number;
  /** Writes the lines (tests); the day's file by default. */
  readonly write?: (file: string, text: string) => Promise<void>;
}

/** One link's counters, kept from its open to its close. */
export class LinkStats {
  readonly #log: NetLog;
  readonly id: string;
  readonly openedAt: number;
  /** Calls waiting for their answer: id → kind, arrival, request bytes. */
  readonly #calls = new Map<string, { kind: string; at: number; bytes: number }>();
  /** Frames and bytes out by kind (`result:<port>.<method>`, `event:<type>`, `welcome`). */
  readonly kinds = new Map<string, [number, number]>();
  /** Pings out: payload → sent at. */
  readonly #pings = new Map<string, number>();
  #pingSeq = 0;

  constructor(log: NetLog, id: string, openedAt: number) {
    this.#log = log;
    this.id = id;
    this.openedAt = openedAt;
  }

  /** A frame from the client (its text); a call is remembered until its answer. */
  received(text: string): void {
    if (!text.startsWith('{"type":"call"') && !text.includes('"type":"call"')) return;
    let frame: { type?: unknown; id?: unknown; port?: unknown; method?: unknown; args?: unknown };
    try {
      frame = JSON.parse(text);
    } catch {
      return;
    }
    if (frame.type !== "call" || typeof frame.id !== "string") return;
    const args = frame.args as { method?: unknown } | null | undefined;
    const inner =
      typeof args === "object" && args !== null && typeof args.method === "string"
        ? `:${args.method}`
        : "";
    this.#calls.set(frame.id, {
      kind: `${String(frame.port)}.${String(frame.method)}${inner}`,
      at: this.#log.now(),
      bytes: text.length,
    });
  }

  /** A frame to the client: counted by kind, and a call's answer logged with its sizes and server time. */
  sent(frame: unknown, bytes: number, sentBytes: number): void {
    const each = frame as { type?: unknown; id?: unknown; ok?: unknown; payload?: unknown };
    let kind = String(each.type);
    if (each.type === "result" && typeof each.id === "string") {
      const call = this.#calls.get(each.id);
      if (call !== undefined) {
        this.#calls.delete(each.id);
        kind = `result:${call.kind}`;
        this.#log.line({
          ev: "call",
          id: this.id,
          kind: call.kind,
          in: call.bytes,
          out: bytes,
          sent: sentBytes,
          server_ms: this.#log.now() - call.at,
          ok: each.ok === true,
        });
      }
    } else if (each.type === "event") {
      const payload = each.payload as { event?: { type?: unknown }; kind?: unknown } | null;
      const inner = payload?.event?.type ?? payload?.kind;
      kind = typeof inner === "string" ? `event:${inner}` : "event";
    }
    const counted = this.kinds.get(kind) ?? [0, 0];
    counted[0] += 1;
    counted[1] += sentBytes;
    this.kinds.set(kind, counted);
  }

  /** The payload of the next ping; its pong is told to {@link pong}. Unanswered earlier pings past their wait are logged lost. */
  ping(): string {
    const now = this.#log.now();
    for (const [payload, at] of this.#pings)
      if (now - at > PING_LOST_MS) {
        this.#pings.delete(payload);
        this.#log.line({ ev: "rtt_miss", id: this.id });
      }
    this.#pingSeq += 1;
    const payload = `p${this.#pingSeq}`;
    this.#pings.set(payload, now);
    return payload;
  }

  /** A pong came back with `payload`; `buffered`: what is still queued to the client. */
  pong(payload: string, buffered: number): void {
    const at = this.#pings.get(payload);
    if (at === undefined) return;
    this.#pings.delete(payload);
    this.#log.line({ ev: "rtt", id: this.id, ms: this.#log.now() - at, buffered });
  }
}

export class NetLog {
  readonly #dir: string;
  readonly now: () => number;
  readonly #write: (file: string, text: string) => Promise<void>;
  #lines: string[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #writing: Promise<void> = Promise.resolve();
  #ready: Promise<void>;

  constructor(options: NetLogOptions) {
    this.#dir = options.dir;
    this.now = options.now ?? Date.now;
    this.#write = options.write ?? ((file, text) => appendFile(file, text));
    this.#ready =
      options.write === undefined ? this.#prepare().catch(() => undefined) : Promise.resolve();
  }

  async #prepare(): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    const oldest = new Date(this.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    for (const name of await readdir(this.#dir))
      if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && name.slice(0, 10) < oldest)
        await rm(join(this.#dir, name), { force: true });
  }

  /** A link opened: its counters, for the frames it carries. */
  opened(
    id: string,
    fields: { client: string; device: string | null; deflate: boolean; wsDeflate: boolean },
  ): LinkStats {
    this.line({ ev: "open", id, ...fields });
    return new LinkStats(this, id, this.now());
  }

  /** A link ended: its totals and bytes by kind. */
  closed(link: LinkStats, fields: Record<string, unknown>): void {
    const kinds: Record<string, [number, number]> = {};
    for (const [kind, counted] of [...link.kinds].sort((a, b) => b[1][1] - a[1][1]))
      kinds[kind] = counted;
    this.line({ ev: "close", id: link.id, open_ms: this.now() - link.openedAt, ...fields, kinds });
  }

  /** What a device saw waiting and for how long (`A0.app.reportEvents`, its `wait` events). */
  waits(
    device: string,
    events: readonly { type: string; name?: string; ms?: number; screen?: string }[],
  ): void {
    for (const event of events)
      if (event.type === "wait")
        this.line({ ev: "wait", device, name: event.name, ms: event.ms, screen: event.screen });
  }

  /** What a device timed itself (`A0.app.reportTimes`). */
  device(device: string, calls: unknown, sends: unknown): void {
    this.line({ ev: "device", device, calls, sends });
  }

  line(fields: Record<string, unknown>): void {
    this.#lines.push(JSON.stringify({ t: new Date(this.now()).toISOString(), ...fields }));
    if (this.#timer === undefined) {
      this.#timer = setTimeout(() => void this.flush(), FLUSH_MS);
      (this.#timer as { unref?: () => void }).unref?.();
    }
  }

  /** Writes what is held to the day's file. */
  flush(): Promise<void> {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    const lines = this.#lines;
    this.#lines = [];
    if (lines.length === 0) return this.#writing;
    const file = join(this.#dir, `${new Date(this.now()).toISOString().slice(0, 10)}.jsonl`);
    this.#writing = this.#writing
      .then(() => this.#ready)
      .then(() => this.#write(file, `${lines.join("\n")}\n`))
      .catch(() => undefined);
    return this.#writing;
  }
}
