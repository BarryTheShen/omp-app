import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { connectTo, Side } from "./relay";

/**
 * The network's only way out of the wall: a proxy (`CONNECT`, and plain `http://` requests) on a socket in the host's
 * folder. It connects to the hosts the person named and refuses every other, in words the agent can read.
 */

/** What a host is reached at when nothing else is said: the web. */
const WEB_PORTS: readonly number[] = [80, 443];
/** A request's first lines, at most. */
const HEAD_MAX = 32 * 1024;

export interface HostAsked {
  readonly host: string;
  readonly port: number;
}

/** How the person's list names a host: by its own name (`own`), by a pattern of names (`pattern`), or not at all. */
export function namedIn(
  { host, port }: HostAsked,
  list: readonly string[],
): "own" | "pattern" | null {
  let found: "pattern" | null = null;
  for (const entry of list) {
    const [, name = "", at] = /^(.*?)(?::(\d+))?$/.exec(entry.trim().toLowerCase()) ?? [];
    if (at === undefined ? !WEB_PORTS.includes(port) : Number(at) !== port) continue;
    if (name === host) return "own";
    if (name === "*" || (name.startsWith("*.") && host.endsWith(name.slice(1)))) found = "pattern";
  }
  return found;
}

/** An address of this computer, or of a network of the person's: no pattern of names means one. */
export function isPrivateAddress(address: string): boolean {
  const v4 = isIP(address) === 4 ? address : /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  // Everything public in IPv6 is in 2000::/3; 2002::/16 wraps an IPv4 address, which may be a private one.
  if (v4 === undefined) return !/^[23]/.test(address) || /^2002:/.test(address);
  const [a = 0, b = 0] = v4.split(".").map(Number);
  return (
    [0, 10, 127].includes(a) ||
    a >= 224 ||
    (a === 100 && b >= 64 && b < 128) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

type Resolve = (host: string) => Promise<readonly string[]>;
const systemsResolve: Resolve = async (host) =>
  (await lookup(host, { all: true })).map(({ address }) => address);

/**
 * The addresses to try for a host the agent asked for; null when it may not reach it. They are what is connected to, so a
 * name cannot mean another computer a moment later.
 */
export async function addressesFor(
  asked: HostAsked,
  list: readonly string[],
  resolve: Resolve = systemsResolve,
): Promise<readonly string[] | null> {
  const named = namedIn(asked, list);
  if (named === null) return null;
  const all = isIP(asked.host) ? [asked.host] : await resolve(asked.host);
  const open = named === "own" ? all : all.filter((address) => !isPrivateAddress(address));
  return open.length === 0 ? null : open;
}

/** What a program behind the wall asks the proxy for. */
interface ProxyRequest {
  readonly asked: HostAsked;
  /** The lines that go on to the host itself (plain http); null for a tunnel. */
  readonly onward: string | null;
  /** How many bytes after its first lines are its own. */
  readonly body: number;
}

/** What a request to a proxy asks for, by its first lines; null when they ask a proxy for nothing. */
export function readHead(head: string): ProxyRequest | null {
  const [first = "", ...lines] = head.split("\r\n");
  const [method = "", target = "", version = ""] = first.split(" ");
  if (!/^HTTP\/1\.[01]$/.test(version)) return null;
  if (method === "CONNECT") {
    const [, host = "", port] = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target) ?? [];
    if (port === undefined) return null;
    return {
      asked: { host: host.toLowerCase(), port: Number(port) },
      onward: null,
      body: Number.POSITIVE_INFINITY,
    };
  }
  const url = URL.parse(target);
  if (url === null || url.protocol !== "http:") return null;
  // One request a connection: a second one on it could be meant for another host.
  const kept = lines.filter(
    (line) => line !== "" && !/^(?:proxy-[\w-]+|connection|keep-alive):/i.test(line),
  );
  const length = /^content-length:\s*(\d+)\s*$/im.exec(kept.join("\n"))?.[1];
  return {
    asked: {
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port === "" ? 80 : Number(url.port),
    },
    onward: [
      `${method} ${url.pathname}${url.search} ${version}`,
      ...kept,
      "Connection: close",
      "",
      "",
    ].join("\r\n"),
    // A body in chunks says itself where it ends, and is not followed here: what comes after it reaches the same host.
    body: kept.some((line) => /^transfer-encoding:/i.test(line))
      ? Number.POSITIVE_INFINITY
      : Number(length ?? 0),
  };
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const answer = (status: string, words: string): Uint8Array =>
  bytes(
    [
      `HTTP/1.1 ${status}`,
      "Content-Type: text/plain; charset=utf-8",
      `Content-Length: ${Buffer.byteLength(words)}`,
      "Connection: close",
      "",
      words,
    ].join("\r\n"),
  );

/** A program behind the wall that asks for a host. */
interface Asking {
  /** Its first lines as they come; null once read. */
  head: Buffer | null;
  /** How much of its request is still to come. */
  left: number;
  readonly side: Side;
}

/** Passes on what is the request's own; what comes after it was meant for another host. */
function pass(asking: Asking, chunk: Uint8Array): void {
  const own = chunk.subarray(0, asking.left);
  asking.left -= own.length;
  if (own.length > 0) asking.side.said(own);
}

/** Opens the way out on a socket's file. `onRefused` hears of each host asked for that is not in the list. */
export function openWayOut(options: {
  readonly path: string;
  readonly hosts: readonly string[];
  readonly onRefused: (asked: HostAsked) => void;
}): { close(): void } {
  const begin = async (near: Side, read: ProxyRequest | null): Promise<void> => {
    const refuse = (status: string, words: string): void => {
      near.write(answer(status, `${words}\n`));
      near.end();
    };
    if (read === null) return refuse("400 Bad Request", "This is a proxy for http and https.");
    const { asked, onward } = read;
    let addresses: readonly string[] | null;
    try {
      addresses = await addressesFor(asked, options.hosts);
    } catch {
      return refuse("502 Bad Gateway", `There is no host ${asked.host}.`);
    }
    if (addresses === null) {
      options.onRefused(asked);
      return refuse(
        "403 Forbidden",
        `The user has not allowed this agent to reach ${asked.host} (port ${asked.port}). If the job needs it, say so in its thread.`,
      );
    }
    for (const hostname of addresses) {
      try {
        await connectTo({ hostname, port: asked.port }, near, (far) => {
          if (onward === null) near.write(bytes("HTTP/1.1 200 Connection established\r\n\r\n"));
          else far.write(bytes(onward));
        });
        return;
      } catch {
        // The next address, if there is one.
      }
    }
    refuse("502 Bad Gateway", `${asked.host} does not answer on port ${asked.port}.`);
  };
  const listener = Bun.listen<Asking>({
    unix: options.path,
    socket: {
      open(socket) {
        socket.data = { head: Buffer.alloc(0), left: 0, side: new Side(socket) };
      },
      data(socket, chunk) {
        const { head, side } = socket.data;
        if (head === null) {
          pass(socket.data, chunk);
          return;
        }
        const all = Buffer.concat([head, chunk]);
        const end = all.indexOf("\r\n\r\n");
        if (end === -1 && all.length <= HEAD_MAX) {
          socket.data.head = all;
          return;
        }
        socket.data.head = null;
        if (end === -1) {
          side.write(answer("431 Request Header Fields Too Large", "Too many headers.\n"));
          side.end();
          return;
        }
        const read = readHead(all.toString("latin1", 0, end + 4));
        socket.data.left = read?.body ?? 0;
        pass(socket.data, all.subarray(end + 4));
        void begin(side, read);
      },
      drain: (socket) => socket.data.side.drain(),
      close: (socket) => socket.data.side.closed(),
      error: (socket) => socket.data.side.closed(),
    },
  });
  return { close: () => listener.stop(true) };
}
