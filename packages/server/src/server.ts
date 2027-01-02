import { join } from "node:path";
import { promisify } from "node:util";
import { deflateRawSync, gzip } from "node:zlib";
import type {
  CapabilityMap as CapabilityMapType,
  HarnessInfo,
  ServerFrame,
  StreamKey,
} from "@omp-app/contracts";
import {
  APP_PROTOCOL,
  CapabilityMap,
  DEFLATED_FRAME_MIN_BYTES,
  DOWNLOAD_PATH_PREFIX,
  FRAME_CONTEXT_MARK,
  FRAMES_CONTEXT_PARAM,
  FRAMES_DEFLATE,
  FRAMES_PARAM,
  FrameContext,
  jsonWithoutHalves,
  LAUNCH_TICKET_PATH,
  LINK_SILENCE_LIMIT_SECONDS,
  PING_PATH,
  PREVIEW_PATH,
  REST_BEAT_EVERY_MS,
  ServerFrame as ServerFrameSchema,
  SOCKET_PROTOCOL,
  WelcomeFrame as WelcomeFrameSchema,
} from "@omp-app/contracts";
import type { AnswerOrder } from "./answer-order";
import { APP_UPDATES_PREFIX, appUpdatesRoute } from "./app-updates/route";
import type { CarriedLink, CarryLink, RelayHost } from "./browser/edge-relay";
import { HTTP_IDLE_SECONDS } from "./connection-rules";
import {
  type DevicePairing,
  deviceCookie,
  deviceKeyOf,
  deviceKeyOfProtocols,
  forwardedTailnetAddress,
  type MachineNamer,
  offeredProtocols,
  pairingRoute,
} from "./devices";
import type { AccessLink } from "./devices/access/link";
import { type DeviceAccessServer, deviceAccessRoute } from "./devices/access/routes";
import { Dispatcher, type DispatcherSession } from "./dispatcher";
import { liteFrameAncestors } from "./frame-ancestors";
import { launchTokenDigest } from "./launch-history";
import { LaunchTickets, launchTicketRoute } from "./launch-tickets";
import { newLaunchToken } from "./launch-token";
import { LINK_BEAT_LOOK_MS, LinkBeat } from "./link-beat";
import type { Logger } from "./logging";
import { type LinkStats, type NetLog, PING_EVERY_MS } from "./netlog";
import { PacedLink } from "./paced-link";
import type { PortRegistry } from "./registry/ports";
import { PORT_REGISTRY } from "./registry/ports";
import type { RemoteOrigin } from "./remote-origin";
import { EventReplayHub } from "./replay";
import type { RestingLinks } from "./resting-links";
import type { OpenLinks } from "./shown-check";
import { UiFiles } from "./ui-files";

const DEFAULT_PORT = 4317;
const DEFAULT_SERVER_VERSION = "0.0.0";
const DEFAULT_REPLAY_LIMIT = 256;
/** The most `stop()` waits for Bun to finish closing connections. */
const STOP_WAIT_MS = 1_000;
/** How often connections whose socket closed unheard are looked for (`Dispatcher.sweep`). */
const SWEEP_MS = 60_000;
/** How much of a client's user agent the log keeps, to tell the desktop app, a browser and a phone apart. */
const CLIENT_CHARACTERS = 160;
/** A frame over this many bytes (before compression) is logged as `frame.large`: whose it is, never what it holds. */
const LARGE_FRAME_BYTES = 512 * 1024;

/**
 * About what a frame takes on a link whose WebSocket compresses (Bun does not say): a small one repeats those before it
 * and shrinks to a few percent, a larger one about as much as on its own.
 */
const deflatedByBrowserLink = (text: string): number =>
  text.length < DEFLATED_FRAME_MIN_BYTES
    ? Math.ceil(text.length / 12)
    : deflateRawSync(text).length;

/** A frame as the message of a link that keeps what came before (`FRAMES_CONTEXT_PARAM`). */
function packedAgainst(context: FrameContext, text: string): Uint8Array<ArrayBuffer> {
  const frame = Buffer.from(text);
  const dictionary = context.before;
  const deflated = deflateRawSync(frame, dictionary === undefined ? {} : { dictionary });
  context.add(frame);
  const message = new Uint8Array(deflated.length + 1);
  message[0] = FRAME_CONTEXT_MARK;
  message.set(deflated, 1);
  return message;
}

export interface AppServerOptions {
  readonly port?: number;
  readonly token?: string;
  readonly origins?: readonly string[];
  /** The HTTPS address the app may also be opened at (`OMP_APP_REMOTE_ORIGIN`, see `remote-origin.ts`). */
  readonly remote?: RemoteOrigin;
  readonly instanceId?: string;
  readonly serverVersion?: string;
  readonly omp?: { readonly version: string } | null;
  readonly capabilities?: CapabilityMapType;
  /** The harnesses the server runs chats with, omp first, as its welcome names them. */
  readonly harnesses?: readonly HarnessInfo[];
  readonly replayLimit?: number;
  readonly replay?: EventReplayHub;
  /** The new UI's built folder, served at the app's root (default: `apps/ui/dist` in the working folder). */
  readonly uiRoot?: string;
  /** Where the files of the UI's earlier builds are kept for pages still on one (`ui-files.ts`). None are without it. */
  readonly uiFilesDir?: string;
  /**
   * The pages that may show the lite view (`/lite`, #2843) in a frame, on top of the browser extensions' and
   * VS Code's panels, which always may (`OMP_APP_FRAME_ANCESTORS`, see `frame-ancestors.ts`); no other page of
   * the app may ever be framed.
   */
  readonly frameAncestors?: readonly string[];
  readonly registry?: PortRegistry;
  /** Where connections and failed calls are recorded; nothing is logged without one. */
  readonly logger?: Logger;
  /** The network log (`netlog.ts`): each page's link, its round trips, calls and bytes. Off without it. */
  readonly netLog?: NetLog;
  /** Which answers keep their place behind a chat's events over a full link (`answer-order.ts`). */
  readonly answerOrder?: AnswerOrder;
  /** Whose program runs the chat a call is about, where it is not omp's: the log's lines name it (`chatLog`). */
  readonly harnessOf?: (args: unknown) => string | undefined;
  /** Puts the pictures that went ahead of a message back into it (`pictures/ahead.ts`). */
  readonly filled?: (args: unknown) => unknown;
  /** The open links, for what asks where a chat's events are (`shown-check.ts`). */
  readonly links?: OpenLinks;
  /** The links of apps that go on behind others (`resting-links.ts`). */
  readonly resting?: RestingLinks;
  /** Each call's handling time by kind, for the slow-load alarm (`DispatcherOptions.timed`). */
  readonly timed?: (kind: string, ms: number) => void;
  /** An app connected, with its name and version (`DispatcherOptions.greeted`). */
  readonly greeted?: (connectionId: string, client: { name: string; version: string }) => void;
  /** Digests (`launchTokenDigest`) of the launch tokens earlier starts printed: a link with one of them reads as expired, not as never printed. */
  readonly earlierLaunchTokens?: ReadonlySet<string>;
  /** Device pairing: a paired device signs in with its key's cookie, and `/pair/*` pairs new ones. */
  readonly devices?: DevicePairing;
  /** Names the computer a pairing page is on, for the suggested name of a new device (`devices/machine.ts`); none by default. */
  readonly machineOf?: MachineNamer;
  /** Agent access to enrolled machines (#20): enrollment, and each machine's access link. Off without it. */
  readonly deviceAccess?: DeviceAccessServer;
  /**
   * What the app's own commands tell the running app, by the path each posts to: a job's word to a Workbench thread when it
   * ends (`omp-app thread`), a program's to an agent (`omp-app agent wake`). Taken from this computer only, with the launch
   * token, as the server's own pairing routes are.
   */
  readonly commandHooks?: ReadonlyMap<string, (args: unknown) => Promise<unknown>>;
  /**
   * The relay for the user's own browser: a paired device's carrier (`omp-app relay`, the desktop app) brings its
   * browser to it at `/browser-relay` (`CarryLink`: the extension's connection, or the control link and channels of the
   * relay omp's native host serves there), so no tunnel to this computer is needed. Off without it.
   */
  readonly browserRelay?: Pick<RelayHost, "carry">;
  /**
   * The iPhone app's updates over the air (`/app-updates/`, `app-updates/route.ts`): kept in `dir`, served only to paired
   * devices. Off without it, or without pairing.
   */
  readonly appUpdates?: { readonly dir: string };
  /**
   * Files streamed at `/download/<ticket>` (`workspace-files/downloads.ts`), for links a signed-in connection asked
   * for. Off without it.
   */
  readonly downloads?: { serve(request: Request, url: URL): Promise<Response | undefined> };
}

export interface AppServer {
  readonly port: number;
  readonly token: string;
  readonly instanceId: string;
  readonly url: string;
  readonly dispatcher: Dispatcher;
  readonly publish: Dispatcher["publish"];
  stop(): Promise<void>;
}

export interface UpgradeClose {
  readonly closeCode: 4401 | 4403;
  readonly reason:
    | "invalid token"
    | "expired token"
    | "origin not allowed"
    | "not paired"
    | "this key only lends a browser";
}

/** A connection let in: with the launch link (no device), or as a paired device. */
export interface UpgradeAccepted {
  readonly deviceId: string | null;
}

/**
 * What a page's link carried each way (`Date.now()` times); `backpressured` counts frames Bun had to queue, `bytesOut`
 * and `largestOut` the frames' size before compression, `bytesSent` after the app's own (`FRAMES_DEFLATE`).
 */
interface SocketTraffic {
  readonly openedAt: number;
  framesIn: number;
  framesOut: number;
  bytesOut: number;
  bytesSent: number;
  largestOut: number;
  lastIn: number | null;
  lastOut: number | null;
  backpressured: number;
}

export interface UpgradePolicy {
  readonly token: string;
  readonly origins?: readonly string[];
  readonly port: number;
  readonly earlierLaunchTokens?: ReadonlySet<string>;
  /** The HTTPS address the app is also served at, besides the loopback ones. */
  readonly remote?: RemoteOrigin;
  /** The paired device a key belongs to; absent when the server pairs no devices. */
  readonly deviceForKey?: (key: string) => string | undefined;
  /** A paired computer that only lends its browser (`omp-app relay`): its key, in a file there, opens nothing else. */
  readonly lendsBrowser?: (deviceId: string) => boolean;
}

/** What a carrier's `/browser-relay` socket brings, by its query; the device it signed in as is added at its open. */
type CarryLinkKind =
  | { readonly kind: "extension" | "relay"; readonly awake: boolean; readonly beat: boolean }
  | { readonly kind: "channel"; readonly id: string };

function carryLinkKind(url: URL): CarryLinkKind {
  const channel = url.searchParams.get("channel");
  if (channel !== null) return { kind: "channel", id: channel };
  return {
    kind: url.searchParams.get("link") === "relay" ? "relay" : "extension",
    awake: url.searchParams.has("awake"),
    beat: url.searchParams.has("beat"),
  };
}

function requestedPort(options: AppServerOptions): number {
  const configured = options.port ?? Number(Bun.env.OMP_APP_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(configured) || configured < 0 || configured > 65_535) {
    throw new Error("OMP_APP_PORT must be an integer from 0 through 65535");
  }
  return configured;
}

function defaultOrigins(port: number): readonly string[] {
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
}

function originAllowed(origin: string | null, policy: UpgradePolicy): boolean {
  if (origin === null) return false;
  if (origin === policy.remote?.origin) return true;
  return (policy.origins ?? defaultOrigins(policy.port)).includes(origin);
}

function hostAllowed(request: Request, policy: UpgradePolicy): boolean {
  const host = request.headers.get("host")?.toLowerCase();
  if (host !== undefined && host === policy.remote?.host) return true;
  return host === `127.0.0.1:${policy.port}` || host === `localhost:${policy.port}`;
}

function constantTimeEqual(expected: string, actual: string): boolean {
  const encoder = new TextEncoder();
  const expectedBytes = encoder.encode(expected);
  const actualBytes = encoder.encode(actual);
  if (expectedBytes.byteLength !== actualBytes.byteLength) return false;
  return crypto.timingSafeEqual(expectedBytes, actualBytes);
}

function forbiddenUpgrade(): Response {
  return new Response(null, { status: 403 });
}

/**
 * Whether a request came from another computer through what serves the app's remote address (a reverse proxy, a
 * tunnel, Tailscale Serve): it asks for that address (its Host), or the proxy marked it, as most do with `X-Forwarded-For`
 * or `X-Forwarded-Host` over anything the client sent (Tailscale Serve and Caddy always; nginx when set up to). Such a
 * request is from another computer whatever its Origin says.
 */
function throughProxy(request: Request, policy: UpgradePolicy): boolean {
  const host = request.headers.get("host")?.toLowerCase();
  return (
    (policy.remote !== undefined && host === policy.remote.host) ||
    request.headers.has("x-forwarded-for") ||
    request.headers.has("x-forwarded-host")
  );
}

/**
 * Returns an HTTP rejection for a bad Host, a close decision after upgrade for auth failures, or who was let in: a
 * paired device's key (its cookie, or the key a panel whose host keeps it offers in the socket's protocols: another
 * app's frame keeps no cookie of the app), else the launch link's token. The key comes first, so a page that holds both
 * is its device. The token is taken from the server's own computer only: a page at the remote address pairs instead, so
 * one with the token and no key is told it is not paired, and so is any request that came through a proxy, whatever
 * Host and Origin it names.
 */
export function authorizeWebSocketUpgrade(
  request: Request,
  policy: UpgradePolicy,
): Response | UpgradeClose | UpgradeAccepted {
  const url = new URL(request.url);
  const candidate = url.searchParams.get("token") ?? "";
  if (!hostAllowed(request, policy)) return forbiddenUpgrade();
  if (!originAllowed(request.headers.get("origin"), policy)) {
    return { closeCode: 4403, reason: "origin not allowed" };
  }
  // The first key that names a paired device: the cookie, the protocols, then `?device=` (a panel loaded before its key
  // moved to the protocols sends it in the address until it loads again). A stale cookie hides no valid key after it.
  const keys = [
    deviceKeyOf(request),
    deviceKeyOfProtocols(request),
    url.searchParams.get("device") || undefined,
  ];
  for (const key of keys) {
    const deviceId = key === undefined ? undefined : policy.deviceForKey?.(key);
    if (deviceId === undefined) continue;
    if (url.pathname !== "/browser-relay" && policy.lendsBrowser?.(deviceId) === true)
      return { closeCode: 4403, reason: "this key only lends a browser" };
    return { deviceId };
  }
  const remotePage =
    policy.remote !== undefined && request.headers.get("origin") === policy.remote.origin;
  if (policy.deviceForKey !== undefined && (candidate === "" || remotePage)) {
    return { closeCode: 4401, reason: "not paired" };
  }
  if (throughProxy(request, policy)) return { closeCode: 4401, reason: "not paired" };
  if (candidate !== "" && constantTimeEqual(policy.token, candidate)) return { deviceId: null };
  const expired = policy.earlierLaunchTokens?.has(launchTokenDigest(candidate)) === true;
  return { closeCode: 4401, reason: expired ? "expired token" : "invalid token" };
}

/** Whether a request's Host and Origin are one of the app's own pages (the WebSocket's check, for `/pair/*`). */
function fromAppPage(request: Request, policy: UpgradePolicy): boolean {
  return hostAllowed(request, policy) && originAllowed(request.headers.get("origin"), policy);
}

/** Whether a request came to the loopback address from no web page and no proxy: a program on the server's own computer. */
function fromThisComputer(request: Request, port: number): boolean {
  const local = { token: "", port };
  return (
    hostAllowed(request, local) &&
    request.headers.get("origin") === null &&
    !throughProxy(request, local)
  );
}

/** Whether a request came from a page this app serves at the loopback address, through no proxy. */
function fromPageHere(request: Request, port: number): boolean {
  const local = { token: "", port };
  return fromAppPage(request, local) && !throughProxy(request, local);
}

/**
 * The file a static request names under `root`, or undefined for a path that could leave it. A `..` between either
 * separator is refused: Windows takes a backslash for one too. The path is joined as the system writes paths, which a
 * Windows folder given as `\\?\D:\…` (as the desktop window resolves its resources) needs: Windows does not read a `/`
 * inside such a path as a separator.
 */
function safeStaticPath(root: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes("\0")) return undefined;
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^[\\/]+/, "");
  if (relative.split(/[\\/]/).includes("..")) return undefined;
  return join(root, relative);
}

/**
 * What the app's pages may load by themselves: pictures, styles, fonts and frames of this server, and what they hold
 * already. A diagram, a drawing or a card in a chat names addresses of the model's choosing (a node's picture in Mermaid,
 * a style's `url()`, a widget that leaves for another page), with whatever words it puts in them, and the page asked for
 * them as it drew. Links still open with a click.
 */
const PAGE_LOADS =
  "img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; frame-src 'self'; object-src 'none'";

/** Sent with every static response: the app must not be framed by another page, sniffed or referred. */
const STATIC_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": `frame-ancestors 'none'; ${PAGE_LOADS}`,
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** The lite view (#2843): the new UI's page in a shell made for another app's side panel. */
const LITE_PATH = "/lite";

/**
 * The lite view's headers: the browser extensions' and VS Code's panels and the pages `frameAncestors` names may frame
 * it, and only those (CSP, which every browser takes over `X-Frame-Options`, which names no page; it is left out so no
 * older browser refuses them). A panel is still paired, as any device.
 */
function liteHeaders(frameAncestors: readonly string[]): Readonly<Record<string, string>> {
  const { "X-Frame-Options": _refused, ...rest } = STATIC_HEADERS;
  return {
    ...rest,
    "Content-Security-Policy": `frame-ancestors ${liteFrameAncestors(frameAncestors).join(" ")}; ${PAGE_LOADS}`,
  };
}

/**
 * The page an HTML file is shown in (`PREVIEW_PATH`): empty, it takes the file's text from the page around it. A frame
 * the app's page writes itself is held to `PAGE_LOADS`; this one has its own rule: a sandbox, so its origin is nobody's
 * and nothing of the app's is in its reach, and the network, as any page has that is opened in a browser.
 */
const PREVIEW_PAGE = `<!doctype html><script>
addEventListener("message", function once(event) {
  if (event.source !== parent || typeof event.data?.html !== "string") return;
  removeEventListener("message", once);
  document.open();
  document.write(event.data.html);
  document.close();
});
parent.postMessage({ kind: "preview-ready" }, "*");
</script>`;
const PREVIEW_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "sandbox allow-scripts",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-cache",
};

/** Where the old UI was served before it was removed: `/old` and everything under it is sent to the app's root. */
const OLD_PREFIX = "/old";
/** Where the new UI was served before it became the root; links to it are sent on. */
const FORMER_UI_PREFIX = "/v2";

function redirect(location: string): Response {
  return new Response(null, { status: 308, headers: { ...STATIC_HEADERS, Location: location } });
}

/** Vite names each file it builds under `assets/` after its contents, so a browser may keep it for good. */
const KEPT_FOR_GOOD = { "Cache-Control": "public, max-age=31536000, immutable" } as const;

/** Text a browser can take compressed. */
const COMPRESSIBLE = /\.(?:js|mjs|css|html|svg|json|map|txt)$/;

/** Whether the request takes `encoding`: named in Accept-Encoding, and not with `q=0`. */
function accepts(request: Request, encoding: string): boolean {
  return (request.headers.get("accept-encoding") ?? "").split(",").some((part) => {
    const [name, ...parameters] = part.split(";").map((piece) => piece.trim().toLowerCase());
    return name === encoding && !parameters.some((parameter) => /^q=0(?:\.0*)?$/.test(parameter));
  });
}

const gzipFile = promisify(gzip);

/** A UI's text files gzipped, each once, at its first request (3 MB for a whole build); one changed since, again. */
const zipped = new Map<string, { readonly stamp: string; readonly body: Promise<Uint8Array> }>();

function gzipped(path: string, file: Bun.BunFile): Promise<Uint8Array> {
  const stamp = `${file.size} ${file.lastModified}`;
  const kept = zipped.get(path);
  if (kept?.stamp === stamp) return kept.body;
  const body = file.arrayBuffer().then((bytes) => gzipFile(bytes));
  zipped.set(path, { stamp, body });
  body.catch(() => zipped.delete(path));
  return body;
}

/**
 * A file of a UI's build. index.html carries the build's asset hashes, so it is never kept; the hashed assets are kept
 * for good. Text goes compressed to a browser that takes it, whole, so its length is said: a script sent as a stream had
 * none, and one cut off by the server stopping (an update) could end as if it were whole. The browser kept the empty
 * script for good, and that part of the app stayed dead, or the page itself (Dec 2026).
 */
async function serveStatic(
  root: string,
  pathname: string,
  request: Request,
  framing: Readonly<Record<string, string>> = STATIC_HEADERS,
): Promise<Response> {
  const path = safeStaticPath(root, pathname);
  if (path === undefined) return new Response("Bad path", { status: 400, headers: framing });
  const file = Bun.file(path);
  if (!(await file.exists())) return new Response("Not found", { status: 404, headers: framing });
  const cache = /[\\/]index\.html$/.test(path)
    ? { "Cache-Control": "no-store" }
    : /[\\/]assets[\\/][^\\/]+$/.test(path)
      ? KEPT_FOR_GOOD
      : {};
  if (!COMPRESSIBLE.test(path)) return new Response(file, { headers: { ...framing, ...cache } });
  const headers = { ...framing, ...cache, Vary: "Accept-Encoding" };
  // The build puts its scripts and styles there as brotli too (`vite.config.ts`); a browser takes it over HTTPS only.
  const smallest = accepts(request, "br") ? Bun.file(`${path}.br`) : undefined;
  if (smallest !== undefined && (await smallest.exists())) {
    return new Response(smallest, {
      headers: { ...headers, "Content-Type": file.type, "Content-Encoding": "br" },
    });
  }
  if (!accepts(request, "gzip")) return new Response(file, { headers });
  return new Response(await gzipped(path, file), {
    headers: { ...headers, "Content-Type": file.type, "Content-Encoding": "gzip" },
  });
}

function randomId(): string {
  return crypto.randomUUID();
}

export function createAppServer(options: AppServerOptions = {}): AppServer {
  const token = options.token ?? newLaunchToken();
  if (token.length === 0) throw new Error("WebSocket token cannot be empty");
  const tickets = new LaunchTickets();
  const instanceId = options.instanceId ?? randomId();
  const replay = options.replay ?? new EventReplayHub(options.replayLimit ?? DEFAULT_REPLAY_LIMIT);
  const capabilities = CapabilityMap.parse(options.capabilities ?? {});
  const omp = options.omp ?? null;
  const welcome = WelcomeFrameSchema.parse({
    type: "welcome",
    protocol: APP_PROTOCOL,
    instanceId,
    serverVersion: options.serverVersion ?? DEFAULT_SERVER_VERSION,
    omp,
    capabilities,
    ...(options.harnesses === undefined ? {} : { harnesses: options.harnesses }),
  });
  const dispatcher = new Dispatcher({
    registry: options.registry ?? PORT_REGISTRY,
    replay,
    welcome,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.timed === undefined ? {} : { timed: options.timed }),
    ...(options.greeted === undefined ? {} : { greeted: options.greeted }),
    ...(options.answerOrder === undefined ? {} : { answerOrder: options.answerOrder }),
    ...(options.harnessOf === undefined ? {} : { harnessOf: options.harnessOf }),
    ...(options.filled === undefined ? {} : { filled: options.filled }),
  });
  const uiRoot = options.uiRoot ?? `${process.cwd()}/apps/ui/dist`;
  const liteFramedBy = liteHeaders(options.frameAncestors ?? []);
  const uiFiles =
    options.uiFilesDir === undefined
      ? undefined
      : new UiFiles({
          uiRoot,
          dir: options.uiFilesDir,
          failed: (error) =>
            options.logger?.warn("ui_files.failed", {
              error: error instanceof Error ? error.message : String(error),
            }),
        });
  void uiFiles?.served();
  const port = requestedPort(options);
  const origins = options.origins;
  const devices = options.devices;
  const policy = (): UpgradePolicy => ({
    token,
    origins,
    port: bunServer.port ?? port,
    earlierLaunchTokens: options.earlierLaunchTokens,
    ...(options.remote === undefined ? {} : { remote: options.remote }),
    ...(devices === undefined
      ? {}
      : {
          deviceForKey: (key: string) => {
            const id = devices.store.deviceForKey(key)?.id;
            if (id !== undefined) devices.seal.signedIn(id, key);
            return id;
          },
          lendsBrowser: (id: string) =>
            devices.store.list().find((device) => device.id === id)?.kind === "browser-relay",
        }),
  });
  /** Whether a request came over HTTPS: at the remote address, or marked so by what serves it there. */
  const overHttps = (request: Request): boolean =>
    (options.remote !== undefined &&
      request.headers.get("host")?.toLowerCase() === options.remote.host) ||
    request.headers.get("x-forwarded-proto")?.toLowerCase() === "https";
  /** The page a paired device loads sets its key's cookie again, so it lasts while the device is used. */
  const renewed = (request: Request, page: Response): Response => {
    if (devices === undefined || page.status !== 200) return page;
    const key = deviceKeyOf(request);
    if (key === undefined || devices.store.deviceForKey(key) === undefined) return page;
    page.headers.append("Set-Cookie", deviceCookie(key, request, overHttps(request)));
    return page;
  };

  interface SocketData {
    readonly id: string;
    readonly authFailure?: UpgradeClose;
    /** The paired device signed in; null with the launch link. */
    readonly deviceId: string | null;
    /** The client's user agent, for the log. */
    readonly client: string;
    /** Its address on the tailnet, when Tailscale Serve brought it: how it reaches this computer is looked up by it. */
    readonly tailnetAddress?: string;
    /** For a refused connection's log line: where its page was, and whether it brought a device key and a token. */
    readonly origin: string;
    readonly hadKey: boolean;
    readonly hadToken: boolean;
    /** The client asked for its frames deflated by the app (`FRAMES_DEFLATE`), its WebSocket having no compression. */
    readonly deflateFrames: boolean;
    /** And it keeps what came before: each frame is deflated against that (`FRAMES_CONTEXT_PARAM`). */
    readonly frameContext?: FrameContext;
    /** Its WebSocket offered `permessage-deflate`, which this server accepts: frames it is sent are compressed on the way. */
    readonly wsDeflate: boolean;
    session?: DispatcherSession;
    /** A machine's access link (#20), not a page: it never reaches the dispatcher. */
    readonly accessLink?: { readonly knowsJobs: boolean };
    access?: AccessLink;
    /** A carrier of the user's browser (`/browser-relay`), not a page: it never reaches the dispatcher. */
    readonly relayCarrier?: CarryLinkKind;
    carried?: CarriedLink;
    /**
     * A page's traffic, for the log line of a link that ended badly: frames each way and when the last one went. A
     * client that dropped its link for no answer while frames still came in, or while its own frames still arrived here,
     * shows which way the link had stopped.
     */
    traffic?: SocketTraffic;
    /** The link's counters and its round-trip pings for the network log (`netlog.ts`). */
    link?: LinkStats;
    /** What is on its way to the page, and what waits for room (`PacedLink`). */
    paced?: PacedLink;
    pinging?: ReturnType<typeof setInterval>;
    /** Looks for a quiet link to send a beat on (`LinkBeat`). */
    beating?: ReturnType<typeof setInterval>;
  }

  let bunServer: Bun.Server<SocketData>;
  bunServer = Bun.serve<SocketData>({
    hostname: "127.0.0.1",
    port,
    // Only `/pair/*` takes a body, a few hundred bytes; files and messages go over the WebSocket.
    maxRequestBodySize: 64 * 1024,
    // A response may sit unread that long while a slow link stalls (Bun's default is 10 s): the phone's update files (3
    // MB) were cut each time on a cross-border link, "response was empty" at 95 to 99% (2026-12-20).
    idleTimeout: HTTP_IDLE_SECONDS,
    fetch: async (request, server) => {
      const url = new URL(request.url);
      // A device times this beside its link (`Pings`): it says nothing, to anyone who can reach the app.
      if (url.pathname === PING_PATH)
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
      if (url.pathname === LAUNCH_TICKET_PATH) {
        const here = bunServer.port ?? port;
        const from = fromThisComputer(request, here)
          ? "program"
          : fromPageHere(request, here)
            ? "page"
            : "elsewhere";
        return launchTicketRoute(request, { tickets, token, from });
      }
      if (devices !== undefined) {
        const answer = await pairingRoute(request, url, {
          pairing: devices,
          fromAppPage: (each) => fromAppPage(each, policy()),
          fromThisComputer: (each) => fromThisComputer(each, bunServer.port ?? port),
          overHttps,
          isLaunchToken: (candidate) => constantTimeEqual(token, candidate),
          address: () => options.remote?.origin ?? `http://127.0.0.1:${bunServer.port ?? port}`,
          ...(options.machineOf === undefined ? {} : { machineOf: options.machineOf }),
          ...(options.logger === undefined ? {} : { logger: options.logger }),
        });
        if (answer !== undefined) return answer;
      }
      if (options.appUpdates !== undefined && devices !== undefined) {
        if (url.pathname.startsWith(APP_UPDATES_PREFIX) && !hostAllowed(request, policy()))
          return new Response(null, { status: 403 });
        const answer = await appUpdatesRoute(request, url, {
          dir: options.appUpdates.dir,
          deviceForKey: (key) => {
            const device = devices.store.deviceForKey(key);
            return device?.kind === "browser-relay" ? undefined : device?.id;
          },
          ...(options.logger === undefined
            ? {}
            : {
                log: (event: string, fields: Readonly<Record<string, string | number | boolean>>) =>
                  options.logger?.info(event, fields),
              }),
          origin: (each) =>
            `${overHttps(each) ? "https" : "http"}://${each.headers.get("host") ?? `127.0.0.1:${bunServer.port ?? port}`}`,
        });
        if (answer !== undefined) return answer;
      }
      if (options.downloads !== undefined && url.pathname.startsWith(DOWNLOAD_PATH_PREFIX)) {
        if (!hostAllowed(request, policy())) return new Response(null, { status: 403 });
        const answer = await options.downloads.serve(request, url);
        if (answer !== undefined) return answer;
      }
      const hook = options.commandHooks?.get(url.pathname);
      if (hook !== undefined) {
        const answer = (status: number, value: unknown): Response =>
          Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
        if (request.method !== "POST") return answer(405, { error: "Method not allowed" });
        if (!fromThisComputer(request, bunServer.port ?? port))
          return answer(403, { error: "Only on the app's own computer" });
        const bearer = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
        if (bearer === "" || !constantTimeEqual(token, bearer))
          return answer(401, { error: "The app's launch token is needed" });
        const body: unknown = await request.json().catch(() => undefined);
        try {
          return answer(200, await hook(body));
        } catch (error) {
          const code = (error as { appError?: { code?: string } }).appError?.code;
          return answer(code === "not_found" ? 404 : 400, {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (options.deviceAccess !== undefined) {
        const answer = await deviceAccessRoute(request, url, options.deviceAccess, {
          hostAllowed: (each) => hostAllowed(each, policy()),
          upgrade: (each, knowsJobs) =>
            server.upgrade(each, {
              data: {
                id: randomId(),
                deviceId: null,
                client: (each.headers.get("user-agent") ?? "none").slice(0, CLIENT_CHARACTERS),
                origin: "machine",
                hadKey: false,
                hadToken: false,
                deflateFrames: false,
                wsDeflate: false,
                accessLink: { knowsJobs },
              },
            }),
        });
        if (answer !== undefined) return answer === "upgraded" ? undefined : answer;
      }
      if (
        url.pathname === "/ws" ||
        (url.pathname === "/browser-relay" && options.browserRelay !== undefined)
      ) {
        const authorization = authorizeWebSocketUpgrade(request, policy());
        if (authorization instanceof Response) {
          options.logger?.warn("connection.rejected", {
            reason: "host",
            origin: request.headers.get("origin") ?? "none",
          });
          return authorization;
        }
        // A socket that offers protocols must offer the app's: Bun names the first one offered back by itself, which
        // for a panel's key protocol alone would be its key.
        const offered = offeredProtocols(request);
        if (offered.length > 0 && !offered.includes(SOCKET_PROTOCOL)) {
          options.logger?.warn("connection.rejected", {
            reason: "protocol",
            origin: request.headers.get("origin") ?? "none",
          });
          return new Response("Unknown WebSocket protocol", { status: 400 });
        }
        const address = forwardedTailnetAddress(request);
        const data: SocketData = {
          id: randomId(),
          client: (request.headers.get("user-agent") ?? "none").slice(0, CLIENT_CHARACTERS),
          ...(address === undefined ? {} : { tailnetAddress: address }),
          origin: request.headers.get("origin") ?? "none",
          hadKey:
            deviceKeyOf(request) !== undefined ||
            deviceKeyOfProtocols(request) !== undefined ||
            url.searchParams.has("device"),
          hadToken: url.searchParams.has("token"),
          deflateFrames: url.searchParams.get(FRAMES_PARAM) === FRAMES_DEFLATE,
          ...(url.searchParams.get(FRAMES_PARAM) === FRAMES_DEFLATE &&
          url.searchParams.has(FRAMES_CONTEXT_PARAM)
            ? { frameContext: new FrameContext() }
            : {}),
          wsDeflate: (request.headers.get("sec-websocket-extensions") ?? "").includes(
            "permessage-deflate",
          ),
          ...("closeCode" in authorization
            ? { authFailure: authorization, deviceId: null }
            : { deviceId: authorization.deviceId }),
          ...(url.pathname === "/browser-relay" ? { relayCarrier: carryLinkKind(url) } : {}),
        };
        // The app's protocol is named back to a socket that offered it; one that offered none gets none (a browser fails
        // a socket whose server names a protocol it did not offer).
        const upgraded =
          offered.length > 0
            ? server.upgrade(request, {
                headers: { "Sec-WebSocket-Protocol": SOCKET_PROTOCOL },
                data,
              })
            : server.upgrade(request, { data });
        return upgraded ? undefined : new Response("WebSocket upgrade required", { status: 426 });
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method not allowed", { status: 405 });
      }
      if (url.pathname === OLD_PREFIX || url.pathname.startsWith(`${OLD_PREFIX}/`)) {
        return redirect(`/${url.search}`);
      }
      if (url.pathname === FORMER_UI_PREFIX || url.pathname.startsWith(`${FORMER_UI_PREFIX}/`)) {
        // One leading slash only: `/v2//elsewhere.example` must not become a link to another site.
        const rest = url.pathname.slice(FORMER_UI_PREFIX.length).replace(/^\/+/, "");
        return redirect(`/${rest}${url.search}`);
      }
      // The lite view: the new UI's page, which the panels and the pages `frameAncestors` names may frame.
      if (url.pathname === LITE_PATH) {
        return renewed(request, await serveStatic(uiRoot, "/index.html", request, liteFramedBy));
      }
      if (url.pathname === PREVIEW_PATH)
        return new Response(request.method === "HEAD" ? null : PREVIEW_PAGE, {
          headers: PREVIEW_HEADERS,
        });
      // The new UI's own files; one it does not have is a 404, but for those of a build a page is still on.
      const page = await serveStatic(uiRoot, url.pathname, request);
      if (url.pathname === "/" || url.pathname === "/index.html") {
        void uiFiles?.served();
        return renewed(request, page);
      }
      return page.status === 404 && uiFiles !== undefined && url.pathname.startsWith("/assets/")
        ? serveStatic(uiFiles.root, url.pathname, request)
        : page;
    },
    websocket: {
      // Pings keep a quiet link up; a link that answers nothing for this long (a phone in another app, a laptop asleep)
      // is closed, and a page that was away longer knows its link is gone without asking (`linkCheck.ts`).
      idleTimeout: LINK_SILENCE_LIMIT_SECONDS,
      sendPings: true,
      // Frames are JSON and shrink about 14 times (a page load on a test server, 2026-12-17: 1.56 MB in 173 frames,
      // 108 KB deflated), which on a plane's Wi-Fi at 512 kbit/s is 24 s of download against 2. Browsers and the desktop
      // window ask for it; a client that does not (the phone's, the Qt app's) gets its frames as before.
      // Each page's compressor remembers what it has sent: a chat's updates are small and nearly the same each time, and
      // shrink to 5 % that way; compressed each on its own ("shared", what `true` means) they stayed at 69 %.
      perMessageDeflate: { compress: "dedicated", decompress: "shared" },
      // A client that stops reading (an app frozen, a phone suspended) while its chats stream fills Bun's buffer for it;
      // past the limit Bun drops frames. The link is then closed, so the client sees it end and comes back with a fresh
      // read: kept open, it went on with a reply cut off mid-line that no event finished (live test, 2026-12-11).
      closeOnBackpressureLimit: true,
      open: (socket) => {
        if (socket.data.accessLink !== undefined && options.deviceAccess !== undefined) {
          socket.data.access = options.deviceAccess.hub.attach(
            (frame) => {
              socket.send(JSON.stringify(frame));
            },
            (code, reason) => socket.close(code, reason),
            socket.data.accessLink.knowsJobs,
          );
          return;
        }
        if (socket.data.authFailure) {
          // Who was refused and with what: a paired device refused by mistake shows here (Nov 2, an unnamed "not paired").
          options.logger?.warn("connection.rejected", {
            reason: socket.data.authFailure.reason,
            client: socket.data.client,
            origin: socket.data.origin,
            has_key: socket.data.hadKey,
            has_token: socket.data.hadToken,
          });
          // Closed after the open handler, not in it: on macOS a close sent while the upgrade is still being opened
          // reached the client as a dropped connection (1006) rather than the refusal's code, once another
          // connection had come and gone.
          const { closeCode, reason } = socket.data.authFailure;
          setTimeout(() => socket.close(closeCode, reason), 0);
          return;
        }
        if (socket.data.relayCarrier !== undefined && options.browserRelay !== undefined) {
          const kind = socket.data.relayCarrier;
          const link: CarryLink = { ...kind, device: socket.data.deviceId };
          const carried = options.browserRelay.carry(
            {
              send: (data) => {
                socket.send(data);
              },
              close: (code, reason) => socket.close(code, reason),
            },
            link,
          );
          if (typeof carried === "string") {
            setTimeout(() => socket.close(4409, carried.slice(0, 120)), 0);
            return;
          }
          socket.data.carried = carried;
          // Removing the device ends what it carries, as it ends its pages.
          const deviceId = socket.data.deviceId;
          if (devices !== undefined && deviceId !== null) {
            devices.connections.add(socket.data.id, deviceId, (code, reason) =>
              socket.close(code, reason),
            );
            devices.store.seen(deviceId);
          }
          options.logger?.info("browser_relay.carrier", { client: socket.data.client });
          return;
        }
        const traffic: SocketTraffic = {
          openedAt: Date.now(),
          framesIn: 0,
          framesOut: 0,
          bytesOut: 0,
          bytesSent: 0,
          largestOut: 0,
          lastIn: null,
          lastOut: null,
          backpressured: 0,
        };
        socket.data.traffic = traffic;
        const link = options.netLog?.opened(
          socket.data.id.slice(0, 8),
          {
            client: socket.data.client,
            device: socket.data.deviceId?.slice(0, 8) ?? null,
            deflate: socket.data.deflateFrames,
            wsDeflate: socket.data.wsDeflate,
          },
          socket.data.tailnetAddress,
        );
        if (link !== undefined) {
          socket.data.link = link;
          socket.data.pinging = setInterval(() => {
            // Not one at rest: each ping would wake the phone it is on.
            if (options.resting?.has(socket.data.id) === true) return;
            const id = link.ping();
            paced.mark(id);
            socket.ping(id);
          }, PING_EVERY_MS);
        }
        const beat = new LinkBeat();
        const write = (frame: ServerFrame, waitedMs = 0): number => {
          // Bun compresses a frame only when asked (the second argument), and only for a client that negotiated it:
          // without it a link offered compression still carried every frame whole (2026-12-18).
          // Bun drops what it cannot send (status 0: the connection closed, or its buffer is full). The session ends,
          // and the socket with it: a session closed under an open socket left the client waiting on a link that
          // carried nothing more.
          const text = jsonWithoutHalves(JSON.stringify(ServerFrameSchema.parse(frame)));
          // A large frame is announced first, so the client takes the link for busy, not silent, while it comes.
          const coming = beat.coming(text.length);
          if (coming !== null) write(coming);
          // A client that asked gets a larger frame deflated here, as a binary message: its WebSocket compresses
          // nothing, and the phone's chat reads ran to 663 KB a frame on a cross-border link (2026-12-18).
          const context = socket.data.frameContext;
          const packed =
            context !== undefined
              ? packedAgainst(context, text)
              : socket.data.deflateFrames && text.length >= DEFLATED_FRAME_MIN_BYTES
                ? deflateRawSync(text)
                : undefined;
          const status = packed === undefined ? socket.send(text, true) : socket.send(packed);
          if (status === 0) {
            socket.close(1011, "Frames were dropped: reconnect.");
            throw new Error("The connection was closed.");
          }
          const sent =
            packed?.length ?? (socket.data.wsDeflate ? deflatedByBrowserLink(text) : text.length);
          traffic.framesOut += 1;
          traffic.bytesOut += text.length;
          traffic.bytesSent += sent;
          link?.sent(frame, text.length, sent, waitedMs);
          if (text.length > traffic.largestOut) traffic.largestOut = text.length;
          // One frame this big holds a slow link for a minute (a 14.6 MB chat window, Dec 19): named in the log.
          if (text.length > LARGE_FRAME_BYTES)
            options.logger?.warn("frame.large", {
              id: socket.data.id,
              kb: Math.round(text.length / 1024),
              kb_sent: Math.round(sent / 1024),
              of:
                frame.type === "event"
                  ? frame.stream
                  : frame.type === "result"
                    ? frame.id
                    : frame.type,
            });
          traffic.lastOut = Date.now();
          if (status === -1) traffic.backpressured += 1;
          return sent;
        };
        // Only what the link carries is on its way: the rest waits here, where an answer can still go ahead of it.
        const paced = new PacedLink({ write, ping: (id) => socket.ping(id) });
        socket.data.paced = paced;
        options.links?.set(socket.data.id, paced);
        paced.open();
        const dispatcherSocket = {
          id: socket.data.id,
          send: (frame: ServerFrame, after?: StreamKey): void => paced.send(frame, after),
          follows: (stream: StreamKey, seq: number): void => paced.follows(stream, seq),
          drop: (stream: StreamKey): void => paced.drop(stream),
          hold: (stream: StreamKey): void => paced.hold(stream),
          release: (stream: StreamKey): void => paced.release(stream),
          close: (code: number, reason: string) => socket.close(code, reason),
          isOpen: () => socket.readyState === 1,
        };
        socket.data.session = dispatcher.open(dispatcherSocket, socket.data.client);
        socket.data.beating = setInterval(() => {
          const frame = beat.due(
            Date.now(),
            traffic.lastOut ?? traffic.openedAt,
            options.resting?.has(socket.data.id) === true ? REST_BEAT_EVERY_MS : undefined,
          );
          if (frame === null || socket.readyState !== 1) return;
          try {
            write(frame);
          } catch {
            // The link closed meanwhile: its close ends the beat.
          }
        }, LINK_BEAT_LOOK_MS);
        const deviceId = socket.data.deviceId;
        if (devices !== undefined && deviceId !== null) {
          devices.connections.add(socket.data.id, deviceId, (code, reason) =>
            socket.close(code, reason),
          );
          devices.store.seen(deviceId);
        }
      },
      message: (socket, message) => {
        if (socket.data.carried !== undefined) {
          socket.data.carried.receive(
            typeof message === "string" ? message : new Uint8Array(message),
          );
          return;
        }
        if (socket.data.access !== undefined) {
          try {
            socket.data.access.receive(
              typeof message === "string" ? message : Buffer.from(message).toString("utf8"),
            );
          } catch (error) {
            options.logger?.error("device_access.frame_failed", {
              error: error instanceof Error ? error.message : String(error),
            });
          }
          return;
        }
        const traffic = socket.data.traffic;
        if (traffic !== undefined) {
          traffic.framesIn += 1;
          traffic.lastIn = Date.now();
        }
        if (typeof message === "string") socket.data.link?.received(message);
        // A frame that throws must not reach the process's last-resort handler, which ends the server.
        try {
          socket.data.session?.receive(message);
        } catch (error) {
          options.logger?.error("connection.frame_failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      },
      pong: (socket, data) => {
        const id = Buffer.from(data).toString();
        options.links?.heard(socket.data.id);
        socket.data.link?.pong(id, socket.getBufferedAmount());
        socket.data.paced?.pong(id);
      },
      close: (socket, code, reason) => {
        clearInterval(socket.data.pinging);
        clearInterval(socket.data.beating);
        socket.data.paced?.close();
        options.links?.set(socket.data.id, undefined);
        options.resting?.set(socket.data.id, false);
        if (socket.data.carried !== undefined) {
          socket.data.carried.close();
          devices?.connections.remove(socket.data.id);
          return;
        }
        if (socket.data.access !== undefined) {
          options.deviceAccess?.hub.detached(socket.data.access);
          return;
        }
        if (socket.data.session !== undefined)
          dispatcher.close(socket.data.session, { code, reason });
        const traffic = socket.data.traffic;
        if (socket.data.link !== undefined && traffic !== undefined)
          options.netLog?.closed(socket.data.link, {
            code,
            frames_in: traffic.framesIn,
            frames_out: traffic.framesOut,
            bytes_out: traffic.bytesOut,
            bytes_sent: traffic.bytesSent,
            backpressured: traffic.backpressured,
          });
        // A page's link that ended other than by a normal close: what went each way before it did (see `SocketTraffic`).
        if (traffic !== undefined && code !== 1000) {
          const now = Date.now();
          options.logger?.info("connection.traffic", {
            id: socket.data.id.slice(0, 8),
            code,
            open_ms: now - traffic.openedAt,
            frames_in: traffic.framesIn,
            frames_out: traffic.framesOut,
            kb_out: Math.round(traffic.bytesOut / 1024),
            ...(socket.data.deflateFrames ? { kb_sent: Math.round(traffic.bytesSent / 1024) } : {}),
            largest_kb_out: Math.round(traffic.largestOut / 1024),
            last_in_ms: traffic.lastIn === null ? "none" : now - traffic.lastIn,
            last_out_ms: traffic.lastOut === null ? "none" : now - traffic.lastOut,
            backpressured: traffic.backpressured,
            buffered: socket.getBufferedAmount(),
          });
        }
        devices?.connections.remove(socket.data.id);
      },
    },
  });
  const actualPort = bunServer.port ?? port;
  // It never holds the process up: a server that is not stopped still lets it exit.
  const sweeper = setInterval(() => dispatcher.sweep(), SWEEP_MS);
  sweeper.unref();
  let stopped = false;
  const appServer: AppServer = {
    port: actualPort,
    token,
    instanceId,
    url: `http://127.0.0.1:${actualPort}`,
    dispatcher,
    publish: dispatcher.publish.bind(dispatcher),
    async stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(sweeper);
      dispatcher.closeAll();
      // Bun's stop(true) never resolves once the server itself has closed a socket (a rejected
      // token, a protocol error): quitting then hung forever, for example after an old tab with a
      // stale link had been turned away. It stops accepting at once, so waiting a moment is enough.
      await Promise.race([bunServer.stop(true), Bun.sleep(STOP_WAIT_MS)]);
    },
  };
  return appServer;
}

export { DEFAULT_PORT, DEFAULT_REPLAY_LIMIT };
