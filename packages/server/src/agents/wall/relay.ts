/** Two connections joined into one: what one says goes to the other, no faster than it is taken. */

/** What a side keeps for the other before there is one; a client says little until it is answered. */
const EARLY_MAX = 4 * 1024 * 1024;

export class Side {
  #other: Side | null = null;
  #waiting: Uint8Array[] = [];
  /** What came for the other side before it was there. */
  #early: Uint8Array[] = [];
  #earlyBytes = 0;
  #ended = false;
  #closed = false;

  constructor(readonly socket: Bun.Socket<unknown>) {}

  /** Joins two sides; what came before goes on now. */
  join(other: Side): void {
    this.#other = other;
    other.#other = this;
    for (const side of [this, other]) {
      const to = side === this ? other : this;
      for (const chunk of side.#early.splice(0)) to.write(chunk);
      if (side.#closed) to.end();
    }
  }

  /** What this side's connection said. */
  said(chunk: Uint8Array): void {
    if (this.#other !== null) {
      this.#other.write(chunk);
      return;
    }
    this.#earlyBytes += chunk.length;
    if (this.#earlyBytes > EARLY_MAX) this.socket.end();
    // The buffer is used again for the next chunk.
    else this.#early.push(chunk.slice());
  }

  write(chunk: Uint8Array): void {
    if (this.#closed) return;
    this.#waiting.push(this.#waiting.length === 0 ? chunk : chunk.slice());
    this.drain();
  }

  /** Writes what its connection takes; the other side is not read while something waits. */
  drain(): void {
    while (this.#waiting.length > 0) {
      const chunk = this.#waiting[0] as Uint8Array;
      const written = this.socket.write(chunk);
      if (written < 0) return;
      if (written < chunk.length) {
        this.#waiting[0] = chunk.slice(Math.max(0, written));
        this.#other?.socket.pause();
        return;
      }
      this.#waiting.shift();
    }
    if (this.#ended) this.socket.end();
    else this.#other?.socket.resume();
  }

  /** Ends its connection once everything is written. */
  end(): void {
    this.#ended = true;
    if (this.#waiting.length === 0) this.socket.end();
  }

  /** Its connection is gone: so is what the other side says it to. */
  closed(): void {
    this.#closed = true;
    this.#waiting = [];
    this.#other?.end();
  }
}

/** The handlers of a connection whose `data` is its side. */
const joined = {
  data: (socket: Bun.Socket<Side>, chunk: Buffer) => socket.data.said(chunk),
  drain: (socket: Bun.Socket<Side>) => socket.data.drain(),
  close: (socket: Bun.Socket<Side>) => socket.data.closed(),
  error: (socket: Bun.Socket<Side>) => socket.data.closed(),
} as const;

/** Where a connection comes in or goes to: a port of a computer, or a socket's file. */
export type Place =
  | { readonly hostname: string; readonly port: number }
  | { readonly unix: string };

/** Connects to a place and joins it to `near`; `opened` says what either hears before the other. */
export async function connectTo(
  to: Place,
  near: Side,
  opened: (far: Side) => void = () => undefined,
): Promise<void> {
  const handlers = {
    ...joined,
    open(socket: Bun.Socket<Side>) {
      socket.data = new Side(socket);
      opened(socket.data);
      near.join(socket.data);
    },
  };
  // Its side is made as it opens.
  const data = null as unknown as Side;
  await ("unix" in to
    ? Bun.connect<Side>({ unix: to.unix, data, socket: handlers })
    : Bun.connect<Side>({ hostname: to.hostname, port: to.port, data, socket: handlers }));
}

/** Leads every connection that comes in at one place to another, while this program runs. */
export function lead(from: Place, to: Place): void {
  const socket = {
    ...joined,
    open(near: Bun.Socket<Side>) {
      near.data = new Side(near);
      connectTo(to, near.data).catch(() => near.end());
    },
  };
  const listener =
    "unix" in from
      ? Bun.listen<Side>({ unix: from.unix, socket })
      : Bun.listen<Side>({ hostname: from.hostname, port: from.port, socket });
  listener.unref();
}
