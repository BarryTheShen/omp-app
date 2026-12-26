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
 * - `path`: how the link's device reaches this computer over Tailscale, when first known and when it changes (`path`:
 *   `direct`, `relay tok`, `peer relay`).
 * - `call`: one call (`kind`, `in`: request bytes, `out`/`sent`: answer bytes before and after compression, for a browser,
 *   whose WebSocket compresses by itself, about,
 *   `server_ms`: from its arrival to its answer, `queued_ms`: how long the answer then waited for room on the link,
 *   `ok`).
 * - `close`: the link ended (`code`, `open_ms`, totals, and `kinds`: frames and bytes out by kind).
 * - `device`: what a device timed itself (its `reportTimes`: each kind's count, total and worst wait, and its sends).
 */
import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { TailnetPaths } from "./devices/tailnet-paths";

/** How often a link is pinged for its round trip. */
export const PING_EVERY_MS = 5_000;
/** A ping unanswered this long counts as lost. */
export const PING_LOST_MS = 30_000;
/** The most changes of path kept for one device: a path that flaps every few seconds still covers minutes. */
const MOST_PATHS = 60;
const KEEP_DAYS = 7;
const FLUSH_MS = 2_000;

export interface NetLogOptions {
  readonly dir: string;
  readonly now?: () => number;
  /** How the tailnet's devices reach this computer now; without it no path is known. */
  readonly paths?: () => Promise<TailnetPaths>;
  /** Writes the lines (tests); the day's file by default. */
  readonly write?: (file: string, text: string) => Promise<void>;
}

/** The answers whose times are kept for the moments their apps tell afterwards (`verdict.ts`). */
const MOST_ANSWERS = 6_000;

/** Whose link it is: the paired device's key (its start), its client's name, and its tailnet address, if it has one. */
export interface LinkOwner {
  readonly client: string;
  readonly device: string | null;
  /** Only to look its path up by: never written. */
  readonly address?: string;
}

/** One link's counters, kept from its open to its close. */
export class LinkStats {
  readonly #log: NetLog;
  readonly id: string;
  readonly openedAt: number;
  readonly owner: LinkOwner;
  /** Calls waiting for their answer: id → kind, arrival, request bytes. */
  readonly #calls = new Map<string, { kind: string; at: number; bytes: number }>();
  /** How its device reached this computer when last looked. */
  path?: string;
  /** Frames and bytes out by kind (`result:<port>.<method>`, `event:<type>`, `welcome`). */
  readonly kinds = new Map<string, [number, number]>();
  /** Pings out: payload → sent at. */
  readonly #pings = new Map<string, number>();
  #pingSeq = 0;

  constructor(log: NetLog, id: string, openedAt: number, owner: LinkOwner) {
    this.#log = log;
    this.id = id;
    this.openedAt = openedAt;
    this.owner = owner;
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
  sent(frame: unknown, bytes: number, sentBytes: number, waitedMs = 0): void {
    const each = frame as { type?: unknown; id?: unknown; ok?: unknown; payload?: unknown };
    let kind = String(each.type);
    if (each.type === "result" && typeof each.id === "string") {
      const call = this.#calls.get(each.id);
      if (call !== undefined) {
        this.#calls.delete(each.id);
        kind = `result:${call.kind}`;
        const serverMs = this.#log.now() - call.at - waitedMs;
        this.#log.answered(this.owner, each.id, call.kind, { serverMs, bytes: sentBytes });
        this.#log.line({
          ev: "call",
          id: this.id,
          kind: call.kind,
          in: call.bytes,
          out: bytes,
          sent: sentBytes,
          server_ms: serverMs,
          ...(waitedMs > 0 ? { queued_ms: waitedMs } : {}),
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
    void this.#log.lookAtPaths();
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

const answerKey = (owner: LinkOwner, call: string, kind: string): string =>
  `${owner.device ?? ""}\n${owner.client}\n${call}\n${kind}`;

export class NetLog {
  readonly #dir: string;
  readonly now: () => number;
  readonly #write: (file: string, text: string) => Promise<void>;
  #lines: string[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #writing: Promise<void> = Promise.resolve();
  #ready: Promise<void>;
  /** The open links, by id. */
  readonly #links = new Map<string, LinkStats>();
  /** The newest answers' times, oldest first, by whose they were, their call's id and its kind. */
  readonly #answers = new Map<string, { readonly serverMs: number; readonly bytes: number }>();
  readonly #readPaths: (() => Promise<TailnetPaths>) | undefined;
  /** By tailnet address, how it was reached and since when, oldest first. */
  readonly #paths = new Map<string, { readonly at: number; readonly path: string }[]>();
  #pathsAskedAt = Number.NEGATIVE_INFINITY;

  constructor(options: NetLogOptions) {
    this.#dir = options.dir;
    this.now = options.now ?? Date.now;
    this.#readPaths = options.paths;
    this.#write = options.write ?? ((file, text) => appendFile(file, text, { mode: 0o600 }));
    this.#ready =
      options.write === undefined ? this.#prepare().catch(() => undefined) : Promise.resolve();
  }

  async #prepare(): Promise<void> {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const oldest = new Date(this.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    for (const name of await readdir(this.#dir))
      if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && name.slice(0, 10) < oldest)
        await rm(join(this.#dir, name), { force: true });
  }

  /** A link opened: its counters, for the frames it carries. */
  opened(
    id: string,
    fields: { client: string; device: string | null; deflate: boolean; wsDeflate: boolean },
    address?: string,
  ): LinkStats {
    this.line({ ev: "open", id, ...fields });
    const link = new LinkStats(this, id, this.now(), {
      client: fields.client,
      device: fields.device,
      ...(address === undefined ? {} : { address }),
    });
    this.#links.set(id, link);
    void this.lookAtPaths();
    return link;
  }

  /** Looks how the open links' devices reach this computer, at most once a ping's time; each link's change is a line. */
  async lookAtPaths(): Promise<void> {
    const now = this.now();
    if (this.#readPaths === undefined || now - this.#pathsAskedAt < PING_EVERY_MS / 2) return;
    if (![...this.#links.values()].some((link) => link.owner.address !== undefined)) return;
    this.#pathsAskedAt = now;
    const paths = await this.#readPaths();
    for (const link of this.#links.values()) {
      const { address } = link.owner;
      const path = address === undefined ? undefined : paths.get(address);
      if (address === undefined || path === undefined || path === link.path) continue;
      link.path = path;
      this.line({ ev: "path", id: link.id, path });
      const known = this.#paths.get(address) ?? [];
      if (known.at(-1)?.path !== path) known.push({ at: now, path });
      if (known.length > MOST_PATHS) known.shift();
      this.#paths.set(address, known);
    }
  }

  /** How this owner's device reached this computer at `at`; undefined when that is not known. */
  pathAt(owner: LinkOwner, at: number): string | undefined {
    const known = owner.address === undefined ? undefined : this.#paths.get(owner.address);
    // One from before its path was first looked at was reached as it was then.
    return (known?.findLast((each) => each.at <= at) ?? known?.[0])?.path;
  }

  /** Whose link has this id, while it is open. */
  ownerOf(id: string): LinkOwner | undefined {
    return this.#links.get(id)?.owner;
  }

  /** An answer went out: kept a while for the moment its app may tell. */
  answered(
    owner: LinkOwner,
    call: string,
    kind: string,
    time: { readonly serverMs: number; readonly bytes: number },
  ): void {
    const key = answerKey(owner, call, kind);
    // A device's app started again counts its calls from one: the newest answer is the one meant.
    this.#answers.delete(key);
    this.#answers.set(key, time);
    if (this.#answers.size > MOST_ANSWERS) {
      const oldest = this.#answers.keys().next().value;
      if (oldest !== undefined) this.#answers.delete(oldest);
    }
  }

  /** How long the server worked on a call of this owner's, and its answer's bytes on the wire. */
  answerTo(
    owner: LinkOwner,
    call: string,
    kind: string,
  ): { readonly serverMs: number; readonly bytes: number } | undefined {
    return this.#answers.get(answerKey(owner, call, kind));
  }

  /** A link ended: its totals and bytes by kind. */
  closed(link: LinkStats, fields: Record<string, unknown>): void {
    this.#links.delete(link.id);
    const kinds: Record<string, [number, number]> = {};
    for (const [kind, counted] of [...link.kinds].sort((a, b) => b[1][1] - a[1][1]))
      kinds[kind] = counted;
    this.line({ ev: "close", id: link.id, open_ms: this.now() - link.openedAt, ...fields, kinds });
  }

  /** What a device saw waiting and for how long (`A0.app.reportEvents`, its `wait` events). */
  waits(
    device: string,
    events: readonly { type: string; name?: string; ms?: number; kb?: number; screen?: string }[],
  ): void {
    for (const event of events)
      if (event.type === "wait")
        this.line({
          ev: "wait",
          device,
          name: event.name,
          ms: event.ms,
          kb: event.kb,
          screen: event.screen,
        });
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
