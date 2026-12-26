/**
 * Paired devices: each device the app is opened on has a key of its own, given once when it pairs and kept by the
 * device in a cookie its page cannot read. A device pairs either when a device already paired allows it (both show the
 * same 6 digits), or with a code: one that a paired device's screen shows to scan, which that screen then allows
 * (`showCode`), or a one-time code to type, made on a paired device or by `omp-app pair` on the server.
 *
 * The `A0.devices` port is for paired devices; the `/pair/*` routes (`PAIRING_PATHS`) are for a device that is not
 * paired yet, which has no connection.
 */
import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { SCAN_TEXT_SHAPE } from "./scan-code";

/**
 * What a device is, as its pairing screen tells it; "browser-relay" is `omp-app relay`, which carries no page;
 * "iphone-app" is the iPhone app (`apps/native`, #112).
 */
export const DeviceKind = z.enum([
  "home-screen-app",
  "desktop-window",
  "browser",
  "browser-relay",
  "iphone-app",
]);
export type DeviceKind = z.infer<typeof DeviceKind>;

/** The name a device is listed under, chosen when it pairs and changed in Settings → Devices. */
export const DeviceName = z.string().trim().min(1).max(60);
export type DeviceName = z.infer<typeof DeviceName>;

/**
 * The origin of the page that frames a pairing page: another app's panel (a browser extension's, VS Code's webview, a
 * site's frame) in which the page runs, when the page could learn it. A device that paired from a panel holds its key
 * for that app, so whoever allows it is told which app the panel is inside. A pairing page in a frame says `framed`
 * always, and `framedBy` when it knows the origin: a frame whose app does not say who it is still shows as a panel.
 */
export const FramedBy = z
  .string()
  .max(200)
  .regex(
    /^(moz-extension|chrome-extension|vscode-webview|vscode-file|https?):\/\/[A-Za-z0-9.:[\]-]+$/,
  );
export type FramedBy = z.infer<typeof FramedBy>;

/** The cookie that carries a paired device's key: set by the server, never readable by the page (HttpOnly). */
export const DEVICE_COOKIE = "omp-app-device";

/** A device key: 32 random bytes in base64url (43 characters). Anything else signs nothing in. */
export const DEVICE_KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/**
 * How a panel in another app's frame, which no cookie of the app reaches, signs in: its WebSocket offers
 * `SOCKET_PROTOCOL`, then `SOCKET_DEVICE_PROTOCOL_PREFIX` followed by its key. So the key travels in the handshake's
 * `Sec-WebSocket-Protocol` header, not in the address, where a proxy may log it. The server names `SOCKET_PROTOCOL` back.
 * A key is base64url (`DEVICE_KEY_SHAPE`), which a protocol (a token) carries as is; a page offers nothing else there,
 * since the browser refuses a protocol with any other character.
 */
export const SOCKET_PROTOCOL = "omp-app";
export const SOCKET_DEVICE_PROTOCOL_PREFIX = "omp-app.device.";

/**
 * A client whose WebSocket cannot negotiate permessage-deflate (the iPhone app's: React Native's SocketRocket has none)
 * asks for compressed frames with this query parameter on the socket's address (`?frames=deflate`). The server then
 * sends each frame of at least `DEFLATED_FRAME_MIN_BYTES` as a binary message holding the frame's JSON, raw-deflated
 * (RFC 1951); smaller frames stay text. A server that does not know the parameter sends every frame as text.
 */
export const FRAMES_PARAM = "frames";
export const FRAMES_DEFLATE = "deflate";
export const DEFLATED_FRAME_MIN_BYTES = 512;
/**
 * Beside it (`?frames=deflate&context=1`) the client says that it keeps what came before (`FrameContext`). The server
 * then sends every frame, however small, as a binary message: the byte `FRAME_CONTEXT_MARK`, then the frame deflated with
 * the last 32 KB of the link's frames as its dictionary, as a browser's WebSocket does it. A chat's news are nearly the
 * same each time: a busy chat took 5 KB this way where each frame packed on its own took 38 (2026-12-24). A server that
 * does not know the parameter goes on as above, which the client tells by the missing mark.
 */
export const FRAMES_CONTEXT_PARAM = "context";

/** A device's request is answered within this time, or it ends. */
export const PAIRING_REQUEST_MS = 5 * 60_000;
/** A one-time code works once, within this time. */
export const PAIRING_CODE_MS = 10 * 60_000;
/** Wrong entries a one-time code takes before it stops working. */
export const PAIRING_CODE_TRIES = 5;

/** A one-time code: 8 letters and digits without look-alikes (no I, O, 0, 1), shown as two groups of 4. */
export const PairingCodeText = z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/);

/** Writes a one-time code as it is shown and typed: `K7F3-QX9M`. */
export function formatPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** A code as typed: upper case, without the dash or spaces. */
export function normalizePairingCode(typed: string): string {
  return typed.toUpperCase().replace(/[\s-]/g, "");
}

/**
 * What a pairing QR code opens: the app's page with the one-time code in the address's fragment (`#pair=`), which the
 * browser keeps to itself; the page reads it and pairs.
 */
export function pairingLink(address: string, code: string): string {
  return `${address.replace(/\/+$/, "")}/#pair=${code}`;
}

export const PairedDevice = z
  .object({
    id: z.string().min(1),
    name: DeviceName,
    kind: DeviceKind,
    /** ISO time it paired. */
    pairedAt: z.string(),
    /** ISO time it last connected; null before its first connection. */
    lastSeenAt: z.string().nullable(),
    /** It paired from a panel inside another app; absent when it paired as a page of its own (or before this was kept). */
    framed: z.boolean().optional(),
    /** The app whose panel it paired from, when that was known. */
    framedBy: FramedBy.optional(),
  })
  .strict();
export type PairedDevice = z.infer<typeof PairedDevice>;

/** A device that asked to pair and waits for a paired device to allow it. */
export const PairingRequest = z
  .object({
    id: z.string().min(1),
    name: DeviceName,
    kind: DeviceKind,
    /** The 6 digits the asking device shows: allow it only when they match. */
    code: z.string().regex(/^\d{6}$/),
    requestedAt: z.string(),
    expiresAt: z.string(),
    /** The device asks from a panel inside another app; absent when it asks as a page of its own. */
    framed: z.boolean().optional(),
    /** The app whose panel is asking, when that is known. */
    framedBy: FramedBy.optional(),
    /** With `framedBy`: the name of a device that paired from the same app before, else null. */
    framedBefore: z.string().nullable().optional(),
  })
  .strict();
export type PairingRequest = z.infer<typeof PairingRequest>;

/**
 * Where a request to pair comes from, as the server sees it: a device's name is only what it calls itself. On its own and
 * not in `PairingRequest`, as an older app refuses a request with anything new in it (`host.asked-from`).
 */
export const AskedFrom = z.object({
  /** The request's id. */
  id: z.string().min(1),
  /** The server's own computer, a device in its tailnet, anywhere else its address reaches, or not to be told. */
  place: z.enum(["here", "tailnet", "outside", "unknown"]),
  /** That computer's name, when it is known. */
  machine: z.string().nullable(),
});
export type AskedFrom = z.infer<typeof AskedFrom>;

/** The paired devices and the requests waiting, as every paired page hears them change. */
export const DeviceList = z
  .object({
    devices: z.array(PairedDevice),
    requests: z.array(PairingRequest),
  })
  .strict();
export type DeviceList = z.infer<typeof DeviceList>;

/** The list, and which device is the one asking. */
export const DeviceOverview = DeviceList.extend({
  /** This connection's device; null when it signed in with the launch link. */
  thisDeviceId: z.string().nullable(),
}).strict();
export type DeviceOverview = z.infer<typeof DeviceOverview>;

/** Which omp-app a device runs, as a person reads it: a release, or when the phone app's update was published (ms). */
export const AppEdition = z.union([z.string().min(1), z.number().int()]);
export type AppEdition = z.infer<typeof AppEdition>;

/** What a device's app was when it last said (`host.device-versions`). */
export const DeviceRuns = z
  .object({
    deviceId: z.string().min(1),
    /** What it runs; null for a page older than the server remembers. */
    runs: AppEdition.nullable(),
    /** When it last said so (ms). */
    at: z.number().int(),
    /**
     * A newer one there is for it, and what brings it: its page loaded again, the app closed and opened, the desktop
     * app's own Update, or the phone app installed again.
     */
    newer: z
      .object({
        edition: AppEdition,
        by: z.enum(["reload", "reopen", "update", "install"]),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type DeviceRuns = z.infer<typeof DeviceRuns>;

/** A one-time code, and the address to open on the new device. */
export const PairingCode = z
  .object({ code: PairingCodeText, expiresAt: z.string(), address: z.string() })
  .strict();
export type PairingCode = z.infer<typeof PairingCode>;

/** A code shown to scan works for this long; the screen that goes on showing one asks for a new one. */
export const SHOWN_CODE_MS = 2 * 60_000;
/** The screen that shows a code asks how it stands about this often; one that no longer asks has closed. */
export const SHOWN_CODE_ASKED_MS = 1_000;

/**
 * A code this screen shows for a new device to scan (`showCode`): whoever scans it only asks to pair, and only the holder
 * of `id`, which is this screen, may allow that.
 */
export const ShownCode = z.object({
  id: z.string().min(1),
  /** What the QR code holds (`scanLink`). */
  link: z.string(),
  expiresAt: z.string(),
});
export type ShownCode = z.infer<typeof ShownCode>;

/** How a shown code stands. */
export const ShownCodeState = z.discriminatedUnion("state", [
  z.object({ state: z.literal("shown") }),
  /** A device scanned it and waits for this screen's answer. */
  z.object({
    state: z.literal("asks"),
    requestId: z.string().min(1),
    /** What the device calls itself, in its own words. */
    name: DeviceName,
    kind: DeviceKind,
    /** The six digits the device shows too. */
    number: z.string().regex(/^\d{6}$/),
    /** The computer it asks from, when the server knows it. */
    machine: z.string().nullable(),
  }),
  z.object({ state: z.literal("allowed"), name: DeviceName }),
  z.object({ state: z.literal("denied"), name: DeviceName }),
  /** Two devices scanned the one code: neither may pair with it. */
  z.object({ state: z.literal("twice") }),
  /** Nobody scanned it in time, its screen closed, or a device was removed. */
  z.object({ state: z.literal("over") }),
]);
export type ShownCodeState = z.infer<typeof ShownCodeState>;

/** Which devices' words count as the person's own: they bind a chat, and one chat can quote them to another. */
export const DevicesVouched = z
  .object({
    /** What the server checks the person's words with; another one than a device remembers was put there since. */
    mark: z.string().nullable(),
    /** The ids of the devices that count. */
    devices: z.array(z.string().min(1)),
  })
  .strict();
export type DevicesVouched = z.infer<typeof DevicesVouched>;

const ShownCodeArgs = z.object({ id: z.string().min(1) }).strict();

const EmptyArgs = z.object({}).strict();
const DeviceIdArgs = z.object({ deviceId: z.string().min(1) }).strict();
const RequestIdArgs = z.object({ requestId: z.string().min(1) }).strict();

export const DevicesPort = definePort({
  name: "A0.devices",
  methods: {
    list: { args: EmptyArgs, result: DeviceOverview },
    rename: {
      args: z.object({ deviceId: z.string().min(1), name: DeviceName }).strict(),
      result: DeviceOverview,
    },
    /** The device's key stops working at once, and its open pages are disconnected. */
    remove: { args: DeviceIdArgs, result: DeviceOverview },
    allow: { args: RequestIdArgs, result: DeviceOverview },
    deny: { args: RequestIdArgs, result: DeviceOverview },
    /** Where each request that waits comes from (`host.asked-from`). */
    askedFrom: { args: EmptyArgs, result: z.object({ requests: z.array(AskedFrom) }) },
    /** What each device that said so runs, and the newer one there is for it (`host.device-versions`). */
    versions: {
      args: EmptyArgs,
      result: z.object({ devices: z.array(DeviceRuns) }).strict(),
    },
    /** A one-time code to type on a new device; it replaces the one made before. */
    newCode: { args: EmptyArgs, result: PairingCode },
    /** A code for this screen to show (`host.shown-codes`); it works while the screen goes on asking `shownCode`. */
    showCode: { args: EmptyArgs, result: ShownCode },
    shownCode: { args: ShownCodeArgs, result: ShownCodeState },
    /** This screen's answer to the device that scanned its code. */
    answerCode: {
      args: z
        .object({ id: z.string().min(1), requestId: z.string().min(1), allow: z.boolean() })
        .strict(),
      result: ShownCodeState,
    },
    /** The screen closed: its code is over at once. */
    hideCode: { args: ShownCodeArgs, result: EmptyArgs },
    vouched: { args: EmptyArgs, result: DevicesVouched, capability: "host.quotes" },
    /** "It is mine", said on a device that counts: that one counts too. */
    vouchFor: { args: DeviceIdArgs, result: DevicesVouched, capability: "host.quotes" },
  },
  events: {
    changed: { payload: DeviceList },
  },
});
export type DevicesPort = typeof DevicesPort;
export type DevicesClient = PortClient<DevicesPort>;
export type DevicesHandlers<Context> = PortHandlers<DevicesPort, Context>;

/**
 * The launch link's ticket (`#ticket=…`), for the program that opens the browser: every account of the computer can read
 * its arguments. A POST with the launch token as its bearer gives a `LaunchTicket`; one from the page it opened, with that
 * ticket, gives the token (`LaunchTicketUsed`), once and within a minute.
 */
export const LAUNCH_TICKET_PATH = "/launch-ticket";
export const LaunchTicket = z.object({ ticket: z.string().min(1).max(100) });
export type LaunchTicket = z.infer<typeof LaunchTicket>;
export const LaunchTicketUsed = z.object({ token: z.string().min(1) });
export type LaunchTicketUsed = z.infer<typeof LaunchTicketUsed>;

/** The pairing routes, for a device with no key yet (and `omp-app pair` on the server). */
export const PAIRING_PATHS = {
  /** POST `PairingAsk` → `PairingAsked`: ask the paired devices to allow this one. */
  ask: "/pair/ask",
  /** POST `PairingClaim` → `PairingClaimed`: whether the request was allowed; when it was, the key comes as a cookie. */
  claim: "/pair/claim",
  /** POST `PairingCodeEntry` → `PairingCodeEntered`: pair with a one-time code; the key comes as a cookie. */
  code: "/pair/code",
  /**
   * POST `PairingScan` → `PairingScanned`: a code that another screen shows was scanned. It only asks: the key comes
   * with `claim`, once that screen allows it. A server without it answers 404.
   */
  scan: "/pair/scan",
  /** POST, the launch token as a bearer, on the server only → `PairingCode` (`omp-app pair`). */
  newCode: "/pair/new-code",
  /** GET, the launch token as a bearer, on the server only → `DeviceList` (`omp-app devices`). */
  devices: "/pair/devices",
  /** POST `{ deviceId }`, the launch token as a bearer, on the server only → `DeviceList` (`omp-app devices remove`). */
  remove: "/pair/remove",
  /** POST, no body → `PairingMachine`: the computer the page is on, to suggest the new device's name. */
  machine: "/pair/machine",
} as const;

export const PairingAsk = z
  .object({
    name: DeviceName,
    kind: DeviceKind,
    framed: z.boolean().optional(),
    framedBy: FramedBy.optional(),
  })
  .strict();
export type PairingAsk = z.infer<typeof PairingAsk>;

export const PairingAsked = z
  .object({
    /** The request's secret: only the device that asked knows it, and only it can collect the key. */
    requestId: z.string().min(1),
    code: z.string().regex(/^\d{6}$/),
    expiresAt: z.string(),
  })
  .strict();
export type PairingAsked = z.infer<typeof PairingAsked>;

/**
 * The name of the computer a pairing page is on, as Tailscale knows it; the server's own name for a page on the server's
 * computer; null when neither is known. The pairing screen suggests it in the new device's name ("Firefox on my-laptop").
 */
export const PairingMachine = z.strictObject({ machine: z.string().nullable() });
export type PairingMachine = z.infer<typeof PairingMachine>;

/**
 * A panel framed by another app (an extension's, an editor's) cannot keep the key's cookie: the browser keeps no
 * cookie of the app in someone else's frame. With `keep: "host"`, the answer that pairs also gives the key, which the
 * page hands to its host (the embed protocol's `credential`); the host gives it back at each load, and the page signs in
 * with it.
 */
const KeepWithHost = z.literal("host");

/** A hash, a proof, or a scanning device's own bytes (`scan-code.ts`). */
const ScanText = z.string().regex(SCAN_TEXT_SHAPE);

export const PairingScan = z
  .object({
    /** The code's name, and the proof that the device holds its secret (`scanProofs`). */
    scan: ScanText,
    proof: ScanText,
    /** The hash of the device's own bytes, which it shows only as it collects its key. */
    by: ScanText,
    name: DeviceName,
    kind: DeviceKind,
    framed: z.boolean().optional(),
    framedBy: FramedBy.optional(),
  })
  .strict();
export type PairingScan = z.infer<typeof PairingScan>;

export const PairingScanned = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("waiting"),
    requestId: z.string().min(1),
    /** The proof that this server made the code. The six digits to show, the device works out itself. */
    proof: ScanText,
    expiresAt: z.string(),
  }),
  /** No screen shows this code now: it ran out, was used, or its window closed. */
  z.object({ status: z.literal("expired") }),
  /** Another device scanned it too: it is over for both. */
  z.object({ status: z.literal("twice") }),
]);
export type PairingScanned = z.infer<typeof PairingScanned>;

export const PairingClaim = z
  .object({
    requestId: z.string().min(1),
    keep: KeepWithHost.optional(),
    /** After `scan`: the bytes whose hash was sent with it, without which a copied answer collects nothing. */
    scanner: ScanText.optional(),
  })
  .strict();
export type PairingClaim = z.infer<typeof PairingClaim>;

/** The key, only when the request asked to keep it with a host. */
const PairedKey = z.string().min(1).optional();

export const PairingClaimed = z.discriminatedUnion("status", [
  z.object({ status: z.literal("waiting") }).strict(),
  z.object({ status: z.literal("paired"), deviceId: z.string().min(1), key: PairedKey }).strict(),
  z.object({ status: z.literal("denied") }).strict(),
  z.object({ status: z.literal("expired") }).strict(),
  /** Only after `scan`: another device scanned the code too. */
  z.object({ status: z.literal("twice") }).strict(),
]);
export type PairingClaimed = z.infer<typeof PairingClaimed>;

export const PairingCodeEntry = z
  .object({
    code: z.string().min(1).max(20),
    /** The page's own number: the same code from the same page again, as the answer was lost, gets the same answer. */
    entryId: z
      .string()
      .regex(/^[0-9a-f]{32}$/)
      .optional(),
    name: DeviceName,
    kind: DeviceKind,
    keep: KeepWithHost.optional(),
    framed: z.boolean().optional(),
    framedBy: FramedBy.optional(),
  })
  .strict();
export type PairingCodeEntry = z.infer<typeof PairingCodeEntry>;

export const PairingCodeEntered = z.discriminatedUnion("status", [
  z.object({ status: z.literal("paired"), deviceId: z.string().min(1), key: PairedKey }).strict(),
  z.object({ status: z.literal("wrong"), triesLeft: z.number().int().min(0) }).strict(),
  /** No code works now: none was made, it was used, it ran out of time or of tries. */
  z.object({ status: z.literal("expired") }).strict(),
]);
export type PairingCodeEntered = z.infer<typeof PairingCodeEntered>;
