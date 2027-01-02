/**
 * The chats' door to the person's own browser. Each chat has an address of its own here (`/chat/<its id>`), which its
 * program gives omp as the relay's (`chat-host/own-browser.ts`), so the app knows which chat asks: omp reads there which
 * browser is linked (`/json/version`) and its tabs (`/json/list`), and makes a connection for each tab it drives (`/cdp`).
 * Behind the door is whichever relay the browser is linked to (`RelaySide`). A program without a chat's address, omp in a
 * terminal for one, comes to the door's own. As omp's relay, it answers no web page, and on Linux no program of another
 * account: what answers here is the person, signed in to their sites.
 *
 * It listens from the server's start, also while no browser is linked, and on the port it had before: the chats of a server
 * that restarts go on with the address they have.
 */
import { brand } from "@omp-app/contracts/brand";
import type { Logger } from "../logging";
import { DISCARDED_TABS_PROTOCOL_VERSION } from "../omp-host/relay-protocol";
import { OMP_VERSION } from "../omp-host/version";
import { accountAt } from "../ports/A0/shares/listening";
import { type Answered, type Asked, ChatLine, type Verdict, type Wait } from "./chat-line";
import { isOwnPage } from "./own-pages";
import type { ListedTab, RelaySide } from "./relay-side";

/** As omp's relay: what goes through carries pictures. */
const MAX_PAYLOAD_BYTES = 256 * 1024 * 1024;
const CHAT_PATH = /^\/chat\/([^/]+)(\/.*)$/;

/** What stands behind the door. */
export interface DoorKeeper {
  /** The relay the calls go to now; null while no browser is linked. */
  side(): RelaySide | null;
  /** Whether a call of this chat goes on; `chat` is null for a program without a chat's address. */
  judge(chat: string | null, asked: Asked): Verdict;
  /** Whether the chat hears what happens in the browser. */
  hears(chat: string | null): boolean;
  /** Whether the chat is at work now. */
  works(chat: string | null): boolean;
  /** The tabs this chat is told of, or why it is told of none. */
  tabs(chat: string | null): Promise<readonly ListedTab[] | string>;
  /** A call of the chat waited long and was refused. */
  gaveUp(chat: string | null, wait: Wait): void;
  /** A call of the chat goes to the browser now; what comes back is called with its answer. */
  went(chat: string | null, asked: Asked): Answered | undefined;
}

interface DoorSocket {
  readonly chat: string | null;
  readonly query: string;
  line: ChatLine | null;
}

export interface BrowserDoorOptions {
  /** The port it had before; any free one when there is none, or another program has it now. */
  readonly port?: number;
  /** The addresses of the app (`https://app.example`), whose pages no chat gets to. */
  readonly ownOrigins?: () => readonly string[];
  readonly logger?: Logger;
  readonly holdMs?: number;
}

export class BrowserDoor {
  readonly #options: BrowserDoorOptions;
  readonly #server: Bun.Server<DoorSocket>;
  readonly #sockets = new Set<Bun.ServerWebSocket<DoorSocket>>();
  #keeper: DoorKeeper | null = null;

  constructor(options: BrowserDoorOptions = {}) {
    this.#options = options;
    this.#server = this.#listen(options.port ?? 0);
  }

  get port(): number {
    return this.#server.port as number;
  }

  /** The address of the door, `/chat/<id>` after it for a chat's own. */
  get address(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** Whether an address is one of the app's own pages. */
  readonly isOwnPage = (url: string): boolean => isOwnPage(url, this.#ownOrigins());
  readonly #ownOrigins = (): readonly string[] => this.#options.ownOrigins?.() ?? [];

  /** From now on the calls go by this keeper's word. */
  keep(keeper: DoorKeeper): void {
    this.#keeper = keeper;
  }

  /** Something the calls may wait for has changed: a browser came, the person answered. */
  changed(): void {
    for (const socket of this.#sockets) socket.data.line?.look();
  }

  /** These chats have nothing of the browser any more, and read why. */
  end(chats: readonly string[], why: string): void {
    for (const { data } of this.#sockets)
      if (data.chat !== null && chats.includes(data.chat)) data.line?.leave(why);
  }

  stop(): void {
    for (const socket of this.#sockets) socket.close(1001, "the app's server stops");
    this.#server.stop(true);
  }

  #listen(port: number): Bun.Server<DoorSocket> {
    const serve = (at: number) =>
      Bun.serve<DoorSocket>({
        hostname: "127.0.0.1",
        port: at,
        fetch: (request, server) => this.#fetch(request, server),
        websocket: {
          maxPayloadLength: MAX_PAYLOAD_BYTES,
          // As omp's relay: Bun caps the idle time at 255 s, and its pings find a dead peer.
          idleTimeout: 0,
          open: (socket) => this.#opened(socket),
          message: (socket, message) => socket.data.line?.receive(message),
          close: (socket) => {
            this.#sockets.delete(socket);
            socket.data.line?.close();
          },
        },
      });
    try {
      return serve(port);
    } catch (error) {
      if (port === 0) throw error;
      this.#options.logger?.warn("browser_door.port_taken", { port });
      return serve(0);
    }
  }

  async #fetch(request: Request, server: Bun.Server<DoorSocket>): Promise<Response | undefined> {
    // A browser names its page as the Origin, omp's chats send none; a page whose own name was pointed here is known by it.
    const named = (request.headers.get("host") ?? "").replace(/:\d+$/, "");
    // An image or a link of a page sends no Origin, but every browser says that a page asks.
    if (request.headers.has("sec-fetch-site")) return new Response("Forbidden", { status: 403 });
    if (request.headers.get("origin") || !["127.0.0.1", "localhost"].includes(named))
      return new Response("Forbidden", { status: 403 });
    const peer = server.requestIP(request);
    const account = peer === null ? null : await accountAt(peer.port, this.port);
    if (process.platform === "linux" && account !== process.getuid?.()) {
      this.#options.logger?.warn("browser_door.refused", { account });
      return new Response("Forbidden", { status: 403 });
    }
    const url = new URL(request.url);
    const [, chat = null, path = url.pathname] = CHAT_PATH.exec(url.pathname) ?? [];
    switch (path) {
      case "/cdp":
        return server.upgrade(request, { data: { chat, query: url.search, line: null } })
          ? undefined
          : new Response("websocket upgrade required", { status: 426 });
      case "/json/version": {
        const own = `ws://127.0.0.1:${this.port}${url.pathname.slice(0, -path.length)}/cdp`;
        return Response.json({ ...(await this.#about()), webSocketDebuggerUrl: own });
      }
      case "/json":
      case "/json/list":
        return Response.json(await this.#tabs(chat));
      default:
        return new Response("Not found", { status: 404 });
    }
  }

  /**
   * What the relay says of itself. With no browser linked, what omp takes for a relay it can use, so that the chat
   * connects and reads here why its call does not go on; omp's own words tell it to install the extension.
   */
  async #about(): Promise<Readonly<Record<string, unknown>>> {
    const info = (await this.#keeper?.side()?.look())?.info;
    return (
      info ?? {
        Browser: "Chrome/unknown",
        "Protocol-Version": "1.3",
        "User-Agent": "",
        ompRelayVersion: OMP_VERSION,
        ompRelayDiscardedTabsProtocol: String(DISCARDED_TABS_PROTOCOL_VERSION),
        ompExtensionDiscardedTabsProtocol: String(DISCARDED_TABS_PROTOCOL_VERSION),
        ompRelayCdpClients: 0,
      }
    );
  }

  async #tabs(chat: string | null): Promise<readonly ListedTab[]> {
    const tabs = (await this.#keeper?.tabs(chat)) ?? [];
    // omp shows a chat nothing of an error here: why there is no list stands in it, as its only page.
    if (typeof tabs === "string")
      return [{ id: "none", type: "page", url: "about:blank", title: tabs }];
    return tabs.filter(({ url }) => !this.isOwnPage(url));
  }

  #opened(socket: Bun.ServerWebSocket<DoorSocket>): void {
    const { chat, query } = socket.data;
    this.#sockets.add(socket);
    socket.data.line = new ChatLine({
      query,
      side: () => this.#keeper?.side() ?? null,
      judge: (asked) =>
        this.#keeper?.judge(chat, asked) ?? {
          wait: `${brand.name} is still starting. Try again in a minute.`,
          for: "browser",
        },
      hears: () => this.#keeper?.hears(chat) ?? false,
      works: () => this.#keeper?.works(chat) ?? false,
      gaveUp: (wait) => this.#keeper?.gaveUp(chat, wait),
      went: (asked) => this.#keeper?.went(chat, asked),
      ownOrigins: this.#ownOrigins,
      toChat: (data) => void socket.send(data),
      end: () => socket.close(1001, "the browser left"),
      refused: ({ method }, why) =>
        this.#options.logger?.info("browser_door.call_refused", {
          chat: chat ?? "none",
          method,
          why: why.slice(0, 80),
        }),
      ...(this.#options.holdMs === undefined ? {} : { holdMs: this.#options.holdMs }),
    });
  }
}
