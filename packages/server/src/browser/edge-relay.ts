import {
  discoverRelayEndpoints,
  publishRelayEndpoint,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/discovery";
import {
  type RelayServer,
  startRelayServer,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/server";
import { closeCode } from "../connection-rules";
import type { Logger } from "../logging";
import { awakeOf, awakeWord } from "./awake";
import { type Answered, type Asked, tabOf, type Verdict, type Wait } from "./chat-line";
import type { BrowserDoor, DoorKeeper } from "./door";
import {
  addressSide,
  bridgeSide,
  type ListedTab,
  type RelaySide,
  withoutQueries,
} from "./relay-side";
import { RemoteRelay } from "./remote-relay";
import type { ChatsInBrowser } from "./uses";

/** The port omp's relay extension connects to unless its options say another, and where omp's chats look for it. */
export const EDGE_RELAY_PORT = 9224;

/** A tab of the user's browser, as the relay lists it. */
export interface EdgeTab {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly active: boolean;
}

export interface EdgeRelayState {
  /** A relay answers on the port: the app's own, or the one omp's chats started (one per machine, shared). */
  readonly running: boolean;
  /** The extension is connected: chats can drive the browser now. */
  readonly connected: boolean;
  /** The browser's own name and version, as the extension says. */
  readonly browser: string | null;
  readonly tabs: readonly EdgeTab[];
  /** Why no relay could be started, in plain words; null when all is well. */
  readonly problem: string | null;
  /** A carrier (`omp-app relay`, the desktop app) brings the browser from its computer now. */
  readonly carried: boolean;
}

/** The far end of a carried connection: the carrier's socket on the app's server. */
export interface CarrierEnd {
  send(data: string | Uint8Array): void;
  close(code: number, reason: string): void;
}

/** A carried connection as the server's socket sees it: what the carrier sent goes on to the relay. */
export interface CarriedLink {
  receive(data: string | Uint8Array): void;
  close(): void;
}

/**
 * What a carrier's socket brings (`/browser-relay`): its browser's extension (an extension that connects to
 * 127.0.0.1:9224 itself, up to omp 19.0); the control link of the relay omp's native host serves on its computer (omp
 * 19.1 and later, `?link=relay`); or a channel it opened for one of that relay's sockets (`?channel=<id>`). `device` is
 * the paired device the socket signed in as; `awake`: the carrier can keep its computer awake (`awake.ts`, `?awake=1`).
 */
export type CarryLink =
  | {
      readonly kind: "extension" | "relay";
      readonly device: string | null;
      readonly awake?: boolean;
    }
  | { readonly kind: "channel"; readonly id: string; readonly device: string | null };

/** What the Browser port needs of the relay; `EdgeRelay` is the real one. */
export interface RelayHost {
  ensure(): Promise<void>;
  stop(): void;
  refresh(): Promise<EdgeRelayState>;
  state(): EdgeRelayState;
  /**
   * Joins a carrier's socket to what it brings (`CarryLink`); why not, in plain words, while "Your own browser" is not
   * chosen.
   */
  carry(end: CarrierEnd, link: CarryLink): CarriedLink | string;
}

/** How often the link of a browser on another computer says that it is there. */
export const RELAY_BEAT_MS = 15_000;

const IDLE: EdgeRelayState = {
  running: false,
  connected: false,
  browser: null,
  tabs: [],
  problem: null,
  carried: false,
};
/** What a chat reads while "Your own browser" is not chosen, and while the browser is away. */
const NOT_CHOSEN =
  "The user has not chosen “Your own browser” in the Browser panel of the omp app, so no chat can use their browser. Work without it, or ask them to choose it there.";
const AWAY =
  "The user's browser is not connected to the omp app now: it is closed, or its computer is asleep or offline. A notice comes into this chat once it is back. Go on with what does not need it until then, or end your turn and ask them to open it.";

/** Where omp's chats find local relays (`relay/discovery.ts`, files under `~/.omp/browser-relay/endpoints`). */
export interface RelayDiscovery {
  /** Lists `port` for the chats until the returned function runs. */
  publish(port: number): Promise<() => Promise<void>>;
  /** The relays published now, as `http://127.0.0.1:<port>`, the newest first (omp 19.3 also asks Windows: async). */
  endpoints(): Promise<string[]>;
}

const OMP_DISCOVERY: RelayDiscovery = {
  publish: publishRelayEndpoint,
  endpoints: discoverRelayEndpoints,
};

/**
 * The relays of the person's own browser (omp's `browser.relay`), one of which the chats use through the door
 * (`door.ts`). As omp 19.1 runs it, omp's native host serves a relay on the browser's own computer for as long as the
 * browser runs, on a port of its own, and publishes it (`relay/discovery.ts`). A browser on another computer reaches the
 * app through a carrier (`omp-app relay`, the desktop app), which brings its extension's connection, or that relay, here
 * over the app's own address as a paired device; an extension is taken by the app's own relay, on its usual port
 * (`carry`). That one listens on 127.0.0.1 only, and its CDP side takes any program of this computer's user, as omp's own
 * does. While a carrier is joined, the door is published for the programs that find a relay by themselves; otherwise a
 * browser on this computer stays theirs as it is.
 */
export class EdgeRelay implements RelayHost, DoorKeeper {
  readonly #port: number;
  readonly #door: BrowserDoor;
  readonly #uses: ChatsInBrowser | null;
  readonly #logger: Logger | undefined;
  readonly #cut: () => void;
  #own: { readonly server: RelayServer; readonly side: RelaySide } | null = null;
  /** The relay of a browser on this computer, or another program's on the app's port, while a browser is linked to it. */
  #near: { readonly address: string; readonly side: RelaySide } | null = null;
  readonly #discovery: RelayDiscovery;
  /** Takes the door out of omp's discovery again; set while a carrier is joined. */
  #unpublish: (() => Promise<void>) | null = null;
  /** The relay of a browser on another computer, through its carrier's control link (omp 19.1 and later). */
  #remote: {
    readonly relay: RemoteRelay;
    readonly device: string | null;
    readonly control: CarrierEnd;
  } | null = null;
  /** "Your own browser" is chosen: `ensure` ran and `stop` has not. */
  #wanted = false;
  #carriers = 0;
  /** The computer whose extension was brought last, by the device its carrier signed in as. */
  #carrier: string | null = null;
  /** The links whose computers can be kept awake, and whether each says that it is. */
  readonly #sleepers = new Map<CarrierEnd, boolean>();
  #keepsAwake = false;
  /** What the person calls the browser. */
  #name = "Chrome";
  #problem: string | null = null;
  #state: EdgeRelayState = IDLE;

  constructor(options: {
    readonly port: number;
    readonly door: BrowserDoor;
    /** Who may use it; absent, every program that comes to the door may (tests). */
    readonly uses?: ChatsInBrowser;
    readonly logger?: Logger;
    /** The line to the browser was cut, also where the relay keeps the connections that are made on it. */
    readonly cut?: () => void;
    /** omp's own unless given (tests). */
    readonly discovery?: RelayDiscovery;
  }) {
    this.#port = options.port;
    this.#door = options.door;
    this.#uses = options.uses ?? null;
    this.#logger = options.logger;
    this.#cut = options.cut ?? (() => undefined);
    this.#discovery = options.discovery ?? OMP_DISCOVERY;
    options.door.keep(this);
  }

  /**
   * The relay the chats' calls go to: that of a browser on another computer, else of one on this computer. Null while no
   * browser is linked, also for the moment its line is cut: calls wait then.
   */
  side(): RelaySide | null {
    if (!this.#wanted) return null;
    if (this.#remote !== null) return this.#remote.relay;
    if (this.#own?.server.bridge.ready && (this.#carriers > 0 || this.#near === null))
      return this.#own.side;
    return this.#carriers > 0 ? null : (this.#near?.side ?? null);
  }

  judge(chat: string | null, asked: Asked): Verdict {
    if (!this.#wanted) return { no: NOT_CHOSEN };
    const verdict = this.#uses?.judge(chat, asked) ?? "go";
    if (verdict !== "go") return verdict;
    return this.side() === null ? { wait: AWAY, for: "browser" } : "go";
  }

  went(chat: string | null, asked: Asked): Answered | undefined {
    this.#uses?.linked(true);
    return this.#uses?.used(chat, asked);
  }

  hears(chat: string | null): boolean {
    return this.#uses?.hears(chat) ?? true;
  }

  async tabs(chat: string | null): Promise<readonly ListedTab[] | string> {
    if (!this.#wanted) return NOT_CHOSEN;
    const no = this.#uses?.mayLook(chat) ?? null;
    if (no !== null) return no;
    const side = this.side();
    if (side === null) {
      this.gaveUp(chat, { wait: AWAY, for: "browser" });
      return AWAY;
    }
    return (await side.tabs()).filter(
      ({ id }) => !(this.#uses?.isOthers(tabOf(id) ?? "", chat) ?? false),
    );
  }

  gaveUp(chat: string | null, wait: Wait): void {
    this.#uses?.gaveUp(chat, wait);
  }

  /** The browser linked now: what it is called, and the device that brings it (null for one on this computer). */
  who(): { readonly name: string; readonly device: string | null } | null {
    if (this.side() === null) return null;
    return {
      name: this.#name,
      device: this.#remote?.device ?? (this.#carriers > 0 ? this.#carrier : null),
    };
  }

  /** A relay answers on the app's port when this returns: its own, started now or before, or another program's. */
  async ensure(): Promise<void> {
    this.#wanted = true;
    const there = async () => (await addressSide(this.#ownAddress()).look()).running;
    if (this.#own !== null || (await there())) return;
    try {
      const server = startRelayServer({
        port: this.#port,
        log: (message, data) => this.#logger?.info("edge_relay.log", { message, ...flatten(data) }),
      });
      this.#own = { server, side: bridgeSide(server.bridge) };
      this.#problem = null;
      this.#logger?.info("edge_relay.started", { port: this.#port });
    } catch (error) {
      // Another app's relay may have started between the look and the start: that one serves as well.
      if (await there()) return;
      this.#problem = `Could not start the relay. Another program uses port ${this.#port}.`;
      this.#logger?.warn("edge_relay.start_failed", {
        port: this.#port,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(this.#problem);
    } finally {
      await this.refresh();
    }
  }

  /** Keeps the computer of a carried browser awake while `on`, where its carrier can. */
  keepAwake(on: boolean): void {
    if (on === this.#keepsAwake) return;
    this.#keepsAwake = on;
    for (const end of this.#sleepers.keys()) end.send(awakeWord(on));
  }

  /** That computer says that it stays awake. */
  get awake(): boolean {
    return [...this.#sleepers.values()].includes(true);
  }

  carry(end: CarrierEnd, link: CarryLink): CarriedLink | string {
    const joined = this.#join(end, link);
    if (typeof joined === "string" || link.kind === "channel" || !link.awake) return joined;
    this.#sleepers.set(end, false);
    if (this.#keepsAwake) end.send(awakeWord(true));
    return {
      receive: (data) => {
        const awake = awakeOf(data);
        if (awake === null) joined.receive(data);
        else {
          this.#sleepers.set(end, awake);
          this.#uses?.listed();
        }
      },
      close: () => {
        this.#sleepers.delete(end);
        joined.close();
      },
    };
  }

  #join(carrier: CarrierEnd, link: CarryLink): CarriedLink | string {
    if (!this.#wanted) return "Your own browser is not selected in the Browser panel.";
    if (link.kind === "relay") return this.#carryRelay(carrier, link.device);
    if (link.kind === "channel") {
      const remote = this.#remote;
      if (remote === null || remote.device !== link.device)
        return "No browser is connected from that computer.";
      return remote.relay.join(link.id, carrier);
    }
    // Whatever answers on the port drives the browser: only the relay the app started itself is given it.
    if (this.#own === null)
      return `Another program uses port ${this.#port} on the server, which the relay needs.`;
    const relay = new WebSocket(`ws://127.0.0.1:${this.#port}/ext`);
    relay.binaryType = "arraybuffer";
    const waiting: (string | Uint8Array)[] = [];
    let ended = false;
    this.#carriers += 1;
    this.#carrier = link.device;
    this.#joined();
    const finish = (code: number, reason: string): void => {
      if (ended) return;
      ended = true;
      this.#carriers -= 1;
      this.#left();
      carrier.close(code, reason);
      if (relay.readyState === WebSocket.CONNECTING || relay.readyState === WebSocket.OPEN)
        relay.close(1000);
    };
    relay.onopen = () => {
      for (const data of waiting.splice(0)) relay.send(data);
    };
    relay.onmessage = (event) =>
      carrier.send(
        typeof event.data === "string" ? event.data : new Uint8Array(event.data as ArrayBuffer),
      );
    relay.onclose = (event) =>
      finish(event.code < 1000 ? 1000 : closeCode(event.code), event.reason);
    relay.onerror = () => finish(1011, "The relay closed the connection.");
    this.#logger?.info("edge_relay.carried", { carriers: this.#carriers });
    return {
      receive: (data) => {
        if (ended) return;
        if (relay.readyState === WebSocket.OPEN) relay.send(data);
        else waiting.push(data);
      },
      close: () => finish(1000, ""),
    };
  }

  /** Stops the app's own relay, and with it the carried connections; another program's is theirs to stop. */
  stop(): void {
    this.#wanted = false;
    this.#withdraw();
    this.#endRemote("Your own browser is no longer selected in the Browser panel.");
    this.#door.changed();
    if (this.#own === null) return;
    this.#own.server.stop();
    this.#own = null;
    this.#state = { ...IDLE, problem: this.#problem };
    this.#logger?.info("edge_relay.stopped", { port: this.#port });
  }

  /** Looks at the relay the chats use: whether one answers, the browser linked to it, its tabs. */
  async refresh(): Promise<EdgeRelayState> {
    // A browser on another computer is on its own relay, or, up to omp 19.0, on the app's; otherwise a browser on this
    // computer is on the relay its native host published, the newest first, as omp's chats pick it.
    const near = this.#isCarried() ? null : await this.#nearAddress();
    const nearSide =
      near === null ? null : this.#near?.address === near ? this.#near.side : addressSide(near);
    const side = this.#remote?.relay ?? nearSide ?? this.#own?.side ?? null;
    const { running, info } = side === null ? { running: false, info: null } : await side.look();
    this.#near =
      near !== null && nearSide !== null && info !== null
        ? { address: near, side: nearSide }
        : null;
    const tabs = side === null || info === null ? [] : await side.tabs();
    if (info !== null) this.#name = browserName(String(info["User-Agent"] ?? ""));
    this.#state = {
      running,
      connected: info !== null,
      browser: typeof info?.Browser === "string" ? info.Browser : null,
      tabs: tabs
        .filter(({ type, url }) => type === "page" && !this.#door.isOwnPage(url))
        .map(({ id, url, title, active }) => ({ id, url, title, active: active === "true" })),
      problem: info === null ? this.#problem : null,
      // Read as the look ends: a carrier that left meanwhile is gone in the state too.
      carried: this.#isCarried(),
    };
    this.#uses?.seen(this.side() === null ? null : this.#state.tabs);
    return this.#state;
  }

  state(): EdgeRelayState {
    return this.#state;
  }

  #ownAddress(): string {
    return `http://127.0.0.1:${this.#port}`;
  }

  /** Where the relay of a browser on this computer answers, if one is known. */
  async #nearAddress(): Promise<string | null> {
    const own = this.#ownAddress();
    const published = (await this.#discovery.endpoints()).find(
      (address) => address !== own && address !== this.#door.address,
    );
    return published ?? (this.#own === null ? own : null);
  }

  /** Puts the door into omp's discovery, so that programs which look for a relay there drive the carried browser. */
  #publish(): void {
    void this.#discovery.publish(this.#door.port).then(
      (unpublish) => {
        // The last carrier may have left while the file was written.
        if (this.#isCarried() && this.#unpublish === null) this.#unpublish = unpublish;
        else void unpublish();
      },
      (error: unknown) =>
        this.#logger?.warn("edge_relay.publish_failed", {
          error: error instanceof Error ? error.message : String(error),
        }),
    );
  }

  #withdraw(): void {
    const unpublish = this.#unpublish;
    this.#unpublish = null;
    void unpublish?.();
  }

  #isCarried(): boolean {
    return this.#carriers > 0 || this.#remote !== null;
  }

  /**
   * The control link of the relay omp's native host serves on the carrier's computer (`RemoteRelay`). One computer's
   * browser at a time.
   */
  #carryRelay(control: CarrierEnd, device: string | null): CarriedLink | string {
    // The same computer again: its line went without a word here, and it was turned away until the old link timed out.
    if (this.#remote !== null && device !== null && this.#remote.device === device)
      this.#endRemote("replaced by a newer link");
    if (this.#remote !== null) return "The browser of another computer is already connected.";
    const relay = new RemoteRelay(control, this.#logger);
    const remote = { relay, device, control };
    this.#remote = remote;
    this.#joined();
    // So the computer notices a line that is gone (`native-link.ts`): this link says nothing by itself otherwise.
    const beat = setInterval(() => control.send(JSON.stringify({ t: "beat" })), RELAY_BEAT_MS);
    this.#logger?.info("edge_relay.remote_joined", {});
    return {
      receive: (data) => relay.receive(data),
      close: () => {
        clearInterval(beat);
        if (this.#remote !== remote) return;
        this.#remote = null;
        relay.close();
        this.#left();
        this.#logger?.info("edge_relay.remote_left", {});
      },
    };
  }

  /** A carrier joined: the chats' calls go to its browser, and programs that look for a relay find it. */
  #joined(): void {
    this.#state = { ...this.#state, carried: true };
    if (this.#unpublish === null) this.#publish();
    this.#door.changed();
  }

  #left(): void {
    this.#state = { ...this.#state, carried: this.#isCarried() };
    if (!this.#isCarried()) this.#withdraw();
    this.#cut();
  }

  /** Ends the remote relay's link from this side. */
  #endRemote(reason: string): void {
    const remote = this.#remote;
    if (remote === null) return;
    this.#remote = null;
    remote.relay.close();
    this.#left();
    remote.control.close(4409, reason.slice(0, 120));
  }
}

/** A browser's name by its user agent: Chromium's others all name Chrome, and themselves after it. */
function browserName(userAgent: string): string {
  const others = { "Edg/": "Edge", "OPR/": "Opera", "Vivaldi/": "Vivaldi", "YaBrowser/": "Yandex" };
  return Object.entries(others).find(([mark]) => userAgent.includes(mark))?.[1] ?? "Chrome";
}

/** A log line's data as the app's logger takes it: plain values only. */
function flatten(data: Record<string, unknown> | undefined): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(data ?? {}))
    out[key] = typeof value === "number" ? value : withoutQueries(String(value));
  return out;
}
