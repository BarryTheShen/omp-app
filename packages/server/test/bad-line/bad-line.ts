import { connect, createServer, type Server, type Socket } from "node:net";

/** How a line between an app and its server behaves. */
export interface Weather {
  /** How long a packet takes one way, in ms, and how much longer it may take by chance. */
  readonly delayMs: number;
  readonly jitterMs?: number;
  /** What all connections share, each way. */
  readonly bytesPerSecond: number;
  /** The share of packets lost (0 to 1). Each is sent again, and what follows it on its connection waits for it. */
  readonly loss?: number;
  /** The line is gone for `forMs`, `everyMs` after it was last back. Connections stay open meanwhile. */
  readonly outages?: { readonly everyMs: number; readonly forMs: number };
}

/**
 * The lines the apps are tested on, from what devices had over a cross-border link (December): `good` is only far away;
 * `evening` is his line at its worst hours; `drops out` is a phone on the move or a proxy that changes its route. A
 * dead line is any of them after `die`.
 */
export const LINES = {
  good: { delayMs: 100, jitterMs: 10, bytesPerSecond: 1_500_000 },
  weak: { delayMs: 120, jitterMs: 40, bytesPerSecond: 250_000, loss: 0.02 },
  evening: { delayMs: 150, jitterMs: 80, bytesPerSecond: 30_000, loss: 0.17 },
  "drops out": {
    delayMs: 120,
    jitterMs: 40,
    bytesPerSecond: 250_000,
    loss: 0.02,
    outages: { everyMs: 25_000, forMs: 10_000 },
  },
} as const satisfies Record<string, Weather>;

export type LineName = keyof typeof LINES;

/** What one packet carries at most. */
const PACKET = 1_400;
/** A connection's window as it opens (ten packets, as TCP's), and what it grows to. */
const FIRST_WINDOW = 10 * PACKET;
const LAST_WINDOW = 1024 * 1024;
/** What waits in the line for one connection before its sender is held back, as a socket's buffers do. */
const BUFFER = 256 * 1024;
/**
 * A packet is lost at most this many times in a row. On the evening's line a fourth time comes once in 1,200 packets and
 * holds its connection for 5 to 9 s: which step of a test met it changed with every change of the app, and no limit holds
 * for that step.
 */
const LOST_MOST = 3;
/** How often the line moves its packets on. */
const TICK_MS = 4;
/** The longest a connection sleeps on after an outage, before it tries again. */
const LATE_MS = 15_000;

/** One direction of one connection. */
interface Flow {
  readonly from: Socket;
  readonly to: Socket;
  /** Taken from the sender and not on the line yet. */
  readonly waiting: Buffer[];
  waitingBytes: number;
  /** On the line, in order, with when each arrives; then the ends of their round trips. */
  readonly onWay: { at: number; readonly data: Buffer }[];
  onWayBytes: number;
  readonly acks: { at: number; readonly bytes: number }[];
  unacked: number;
  window: number;
  /** Nothing goes before this: the connection is being made, or it sleeps on after an outage. */
  opensAt: number;
  lastAt: number;
  ended: boolean;
}

/** One direction of the whole line: its connections take turns. */
interface Way {
  readonly flows: Flow[];
  turn: number;
  /** When the line is next free for a packet. */
  freeAt: number;
  bytes: number;
}

/** The same numbers for the same seed, so two runs meet the same weather. */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

export interface LineOptions {
  /** Where the app connects, and where the server listens. */
  readonly listen: { readonly host: string; readonly port: number };
  readonly to: { readonly host: string; readonly port: number };
  readonly weather: Weather;
  readonly seed?: number;
}

/**
 * A bad line between an app and its server: a TCP relay that delays, slows and loses what goes through it, and can be
 * gone while both ends still think they are connected. The apps' tests go through it (`apps/web/bad-lines`), with the
 * same weather in every run, so a release that is slower than the last one shows.
 */
export class BadLine {
  readonly #server: Server;
  readonly #to: LineOptions["to"];
  readonly #random: () => number;
  readonly #up: Way = { flows: [], turn: 0, freeAt: 0, bytes: 0 };
  readonly #down: Way = { flows: [], turn: 0, freeAt: 0, bytes: 0 };
  readonly #sockets = new Set<Socket>();
  #weather: Weather;
  #timer: ReturnType<typeof setInterval> | undefined;
  #outage: ReturnType<typeof setTimeout> | undefined;
  #deadSince: number | null = null;

  private constructor(server: Server, options: LineOptions) {
    this.#server = server;
    this.#to = options.to;
    this.#weather = options.weather;
    this.#random = randomFrom(options.seed ?? 1);
    server.on("connection", (socket) => this.#join(socket));
    this.#timer = setInterval(() => this.#move(), TICK_MS);
    this.#planOutage();
  }

  static start(options: LineOptions): Promise<BadLine> {
    const server = createServer({ allowHalfOpen: true });
    const line = new BadLine(server, options);
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.listen.port, options.listen.host, () => resolve(line));
    });
  }

  /** What arrived so far, each way. */
  get bytes(): { readonly up: number; readonly down: number } {
    return { up: this.#up.bytes, down: this.#down.bytes };
  }

  /** Changes the line from now on; connections stay. */
  become(weather: Weather): void {
    this.#weather = weather;
    this.#planOutage();
  }

  /** From now on nothing gets through, and nothing says so: both ends still think they are connected. */
  die(): void {
    this.#deadSince ??= Date.now();
  }

  /** The line is back. Each connection notices in its own time, the later the longer the line was gone. */
  recover(): void {
    if (this.#deadSince === null) return;
    const now = Date.now();
    const gone = now - this.#deadSince;
    for (const flow of [...this.#up.flows, ...this.#down.flows]) {
      const wakes = now + this.#random() * Math.min(gone / 2, LATE_MS);
      flow.opensAt = Math.max(flow.opensAt, wakes);
      for (const packet of flow.onWay) {
        packet.at = Math.max(packet.at, wakes + this.#weather.delayMs);
        flow.lastAt = Math.max(flow.lastAt, packet.at);
      }
      for (const ack of flow.acks) ack.at = Math.max(ack.at, wakes + 2 * this.#weather.delayMs);
    }
    this.#deadSince = null;
  }

  /** Every connection breaks, as when a device changes networks. */
  cut(): void {
    for (const socket of [...this.#sockets]) socket.destroy();
  }

  async close(): Promise<void> {
    clearInterval(this.#timer);
    clearTimeout(this.#outage);
    this.cut();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  #planOutage(): void {
    clearTimeout(this.#outage);
    const outages = this.#weather.outages;
    if (outages === undefined) return;
    this.#outage = setTimeout(() => {
      this.die();
      this.#outage = setTimeout(() => {
        this.recover();
        this.#planOutage();
      }, outages.forMs);
    }, outages.everyMs);
  }

  #join(app: Socket): void {
    const server = connect({ ...this.#to, allowHalfOpen: true });
    // The app's servers are HTTPS: making the connection and its keys takes two round trips.
    const opensAt = Date.now() + 4 * this.#weather.delayMs;
    this.#carry(this.#up, app, server, opensAt);
    this.#carry(this.#down, server, app, opensAt);
  }

  #carry(way: Way, from: Socket, to: Socket, opensAt: number): void {
    const flow: Flow = {
      from,
      to,
      waiting: [],
      waitingBytes: 0,
      onWay: [],
      onWayBytes: 0,
      acks: [],
      unacked: 0,
      window: FIRST_WINDOW,
      opensAt,
      lastAt: 0,
      ended: false,
    };
    way.flows.push(flow);
    this.#sockets.add(from);
    from.setNoDelay(true);
    from.on("data", (data: Buffer) => {
      flow.waiting.push(data);
      flow.waitingBytes += data.length;
      if (flow.waitingBytes + flow.onWayBytes > BUFFER) from.pause();
    });
    const over = () => {
      flow.ended = true;
    };
    from.on("end", over);
    from.on("error", over);
    from.on("close", () => {
      over();
      this.#sockets.delete(from);
    });
  }

  /** Puts packets on the line and hands over those that arrived. */
  #move(): void {
    if (this.#deadSince !== null) return;
    const now = Date.now();
    for (const way of [this.#up, this.#down]) {
      for (const flow of way.flows) if (flow.to.destroyed) leave(flow);
      this.#send(way, now);
      for (const flow of [...way.flows]) this.#arrive(way, flow, now);
    }
  }

  #send(way: Way, now: number): void {
    const { delayMs, jitterMs = 0, bytesPerSecond, loss = 0 } = this.#weather;
    while (way.freeAt <= now + TICK_MS) {
      const flow = this.#nextOf(way, now);
      if (flow === undefined) return;
      const data = take(flow);
      const takes = (data.length / bytesPerSecond) * 1_000;
      way.freeAt = Math.max(way.freeAt, now) + takes;
      let at = way.freeAt + delayMs + this.#random() * jitterMs;
      // Lost: the sender notices after a round trip, later each time the same packet is lost again.
      let wait = 2 * delayMs;
      for (let lost = 0; lost < LOST_MOST && this.#random() < loss; lost += 1) {
        at += wait;
        way.freeAt += takes;
        wait *= 2;
      }
      flow.lastAt = Math.max(at, flow.lastAt);
      flow.onWay.push({ at: flow.lastAt, data });
      flow.onWayBytes += data.length;
      flow.acks.push({ at: flow.lastAt + delayMs, bytes: data.length });
      flow.unacked += data.length;
    }
  }

  /** The next connection with something to send, in turns. */
  #nextOf(way: Way, now: number): Flow | undefined {
    for (let step = 1; step <= way.flows.length; step += 1) {
      const at = (way.turn + step) % way.flows.length;
      const flow = way.flows[at];
      if (flow === undefined || flow.waitingBytes === 0) continue;
      if (flow.opensAt > now || flow.unacked >= flow.window) continue;
      way.turn = at;
      return flow;
    }
    return undefined;
  }

  #arrive(way: Way, flow: Flow, now: number): void {
    while (flow.onWay[0] !== undefined && flow.onWay[0].at <= now) {
      const { data } = flow.onWay.shift() as { data: Buffer };
      flow.onWayBytes -= data.length;
      way.bytes += data.length;
      if (!flow.to.destroyed) flow.to.write(data);
    }
    while (flow.acks[0] !== undefined && flow.acks[0].at <= now) {
      const { bytes } = flow.acks.shift() as { bytes: number };
      flow.unacked -= bytes;
      flow.window = Math.min(flow.window + bytes, LAST_WINDOW);
    }
    if (flow.from.isPaused() && flow.waitingBytes + flow.onWayBytes < BUFFER / 2)
      flow.from.resume();
    if (flow.ended && flow.waitingBytes === 0 && flow.onWay.length === 0) {
      way.flows.splice(way.flows.indexOf(flow), 1);
      flow.to.end();
    }
  }
}

/**
 * Who should get it is gone: nothing more of it goes over the line. A client that tries again and again while the line is
 * dead leaves tries behind, and each took ten kilobytes of the line once it was back.
 */
function leave(flow: Flow): void {
  flow.waiting.length = 0;
  flow.waitingBytes = 0;
  flow.onWay.length = 0;
  flow.onWayBytes = 0;
}

/** The next packet of what waits. */
function take(flow: Flow): Buffer {
  const first = flow.waiting[0] as Buffer;
  const data = first.subarray(0, PACKET);
  if (data.length === first.length) flow.waiting.shift();
  else flow.waiting[0] = first.subarray(PACKET);
  flow.waitingBytes -= data.length;
  return data;
}
