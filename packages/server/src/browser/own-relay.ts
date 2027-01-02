/**
 * The app's own relay: omp's (`RelayBridge`) within this server, for a browser whose extension connects to no native host.
 * A carried extension is joined to it directly. An extension of omp 19.0 on this computer comes to omp's usual port, where
 * programs also ask whether a browser is linked. That is all there is at the port: whoever reached the browser there would
 * drive it without the person's yes, so chats use the door (`door.ts`).
 */
import {
  RelayBridge,
  type RelaySocket,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/bridge";
import {
  extensionIdForPath,
  installedRelayExtensionStamp,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/extension-files";
import {
  readRelayInstalls,
  registeredRelayExtensionIds,
  syncRelayInstalls,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/installs";
import { RELAY_RECHECK_PATH } from "@oh-my-pi/pi-coding-agent/tools/browser/relay/protocol";
import { VERSION } from "@oh-my-pi/pi-utils/dirs";
import { bridgeSide, type Data, type RelayLine, type RelaySide, textOf } from "./relay-side";

const BY_TOOL =
  "Chats use the user's browser through omp's browser tool, which asks the user first. Use browser.open there.";
const EXTENSION = /^chrome-extension:\/\/([a-p]{32})$/;
const MAX_PAYLOAD_BYTES = 256 * 1024 * 1024;
const PING_MS = 30_000;
/** The tabs a chat works in stand together in the browser, as with omp's own relay. */
const GROUP = { title: "omp", color: "cyan" };

interface Joined {
  readonly extension: string | undefined;
  /** The chat's connection, where the port still gives one; null for an extension. */
  readonly query: string | null;
  link: RelayLine | null;
}

export interface OwnRelayOptions {
  readonly port: number;
  /** Chats of the version before run on, which know no door: the port serves them as it did. */
  readonly open: () => boolean;
  /** An extension's connection ended. */
  readonly cut: () => void;
  readonly log: (message: string, data?: Record<string, unknown>) => void;
}

export class OwnRelay {
  readonly side: RelaySide;
  readonly #options: OwnRelayOptions;
  readonly #bridge: RelayBridge;
  readonly #server: Bun.Server<Joined>;
  readonly #sockets = new Set<Bun.ServerWebSocket<Joined>>();
  readonly #carried = new Set<RelaySocket>();
  readonly #pings: ReturnType<typeof setInterval>;
  readonly #instance = crypto.randomUUID();

  /** Throws where another program has the port. */
  constructor(options: OwnRelayOptions) {
    this.#options = options;
    this.#bridge = new RelayBridge({
      log: options.log,
      group: GROUP,
      // As omp's own relay server: an extension that `omp browser-relay install` put there is kept as new as omp.
      installedStamp: async (id) => {
        const install = (await readRelayInstalls()).find(
          ({ missing, dir }) => !missing && extensionIdForPath(dir) === id,
        );
        return install === undefined ? null : installedRelayExtensionStamp(install.dir);
      },
      updateExtension: async (id) => {
        if (!(await registeredRelayExtensionIds()).includes(id)) return false;
        const synced = await syncRelayInstalls({ mode: "relay" });
        return (
          synced.every(({ status }) => status !== "failed") &&
          synced.some((each) => "ompVersion" in each && each.ompVersion === VERSION)
        );
      },
    });
    this.side = bridgeSide(this.#bridge);
    this.#server = Bun.serve<Joined>({
      hostname: "127.0.0.1",
      port: options.port,
      fetch: (request, server) => this.#fetch(request, server),
      websocket: {
        maxPayloadLength: MAX_PAYLOAD_BYTES,
        idleTimeout: 0,
        open: (socket) => this.#opened(socket),
        message: ({ data }, message) => data.link?.send(message),
        close: (socket) => {
          this.#sockets.delete(socket);
          socket.data.link?.close();
        },
      },
    });
    this.#pings = setInterval(() => {
      for (const socket of this.#sockets) socket.ping();
    }, PING_MS);
    this.#pings.unref();
  }

  /** A browser is linked to it. */
  get ready(): boolean {
    return this.#bridge.ready;
  }

  /** Links a browser by its extension's connection; `end` ends that from this side. */
  join(send: (text: string) => void, end: () => void, extension?: string): RelayLine {
    const socket: RelaySocket = { send, close: end };
    this.#carried.add(socket);
    this.#bridge.extConnected(socket, extension);
    return {
      send: (data: Data) => this.#bridge.extMessage(socket, textOf(data)),
      close: () => {
        if (!this.#carried.delete(socket)) return;
        this.#bridge.extClosed(socket);
        this.#options.cut();
      },
    };
  }

  stop(): void {
    clearInterval(this.#pings);
    for (const socket of this.#carried) socket.close();
    this.#server.stop(true);
  }

  #opened(socket: Bun.ServerWebSocket<Joined>): void {
    const { query, extension } = socket.data;
    this.#sockets.add(socket);
    const send = (data: Data) => void socket.send(data);
    const end = () => socket.close(1000);
    socket.data.link =
      query === null
        ? this.join(send, end, extension)
        : this.side.open(query, { receive: send, ended: end });
  }

  async #fetch(request: Request, server: Bun.Server<Joined>): Promise<Response | undefined> {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const upgraded = (data: Joined) =>
      server.upgrade(request, { data })
        ? undefined
        : new Response("websocket upgrade required", { status: 426 });
    switch (url.pathname.replace(/\/+$/, "")) {
      case "/ext": {
        // A browser names the extension that connects, and only those that omp installed may.
        const extension = EXTENSION.exec(origin ?? "")?.[1];
        const known = extension && (await registeredRelayExtensionIds()).includes(extension);
        if (origin !== null && !known) return new Response("Forbidden", { status: 403 });
        return upgraded({ extension, query: null, link: null });
      }
      case "/json/version":
        return this.#about(url.host);
      case "/cdp":
        if (origin !== null) return new Response("Forbidden", { status: 403 });
        if (!this.#options.open()) return new Response(BY_TOOL, { status: 403 });
        return upgraded({ extension: undefined, query: url.search, link: null });
      case "/json":
      case "/json/list":
        return this.#options.open()
          ? Response.json(this.#bridge.listTargets())
          : new Response(BY_TOOL, { status: 403 });
      case "/json/new":
        return new Response(BY_TOOL, { status: 403 });
      case RELAY_RECHECK_PATH:
        // omp has put a new extension into its folder.
        if (origin !== null || request.method !== "POST")
          return new Response("Forbidden", { status: 403 });
        this.#bridge.recheckExtensions();
        return new Response(null, { status: 204 });
      default:
        return new Response("Not found", { status: 404 });
    }
  }

  #about(host: string): Response {
    const of = { ompRelayInstance: this.#instance };
    if (this.#bridge.ready)
      return Response.json({ ...this.#bridge.versionInfo(`ws://${host}/cdp`), ...of });
    const ompRelayCdpClients = this.#bridge.cdpClientCount;
    const error = "relay extension is not connected";
    return Response.json(
      { ompRelayVersion: VERSION, ...of, error, ompRelayCdpClients },
      { status: 503 },
    );
  }
}
