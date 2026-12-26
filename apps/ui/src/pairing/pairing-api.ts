/**
 * The pairing routes, called by a page that is not paired yet (it has no connection to the app). A key the server gives
 * comes back as a cookie the page never reads; the next load signs in with it.
 */
import {
  type DeviceKind,
  PAIRING_PATHS,
  PairingAsked,
  PairingClaimed,
  PairingCodeEntered,
  PairingMachine,
  PairingScanned,
  readScanLink,
  SCANNER_BYTES,
  type ScanLink,
} from "@omp-app/contracts";
import type { PageFrame } from "./framed-by";
import { type Answer, type ScanAnswer, sendScan } from "./scan";

/** What a contracts schema offers that this file uses: a checked parse. */
interface Checks<T> {
  safeParse(
    value: unknown,
  ): { readonly success: true; readonly data: T } | { readonly success: false };
}

async function post<T>(
  path: string,
  body: unknown,
  schema: Checks<T>,
  timeoutMs?: number,
): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      ...(timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
    });
  } catch {
    return { ok: false, message: "The app could not be reached." };
  }
  const value: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = (value as { error?: unknown } | undefined)?.error;
    return {
      ok: false,
      message: typeof error === "string" ? error : `The app answered ${response.status}.`,
    };
  }
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: "The app answered in a way this page does not know." };
}

/** Asks the paired devices to allow this one: the request's secret and the 6 digits to show. */
export function askToPair(
  name: string,
  kind: DeviceKind,
  frame: PageFrame = {},
): Promise<Answer<PairingAsked>> {
  return post(PAIRING_PATHS.ask, { name, kind, ...frame }, PairingAsked);
}

/**
 * Whether the request was answered; when it was allowed, the key comes as a cookie, and to the page when `keep`. After a
 * scan `scanner` holds the bytes the page made for it.
 */
export function claimPairing(
  requestId: string,
  keep: "host" | null = null,
  scanner?: string,
): Promise<Answer<PairingClaimed>> {
  return post(
    PAIRING_PATHS.claim,
    {
      requestId,
      ...(keep === null ? {} : { keep }),
      ...(scanner === undefined ? {} : { scanner }),
    },
    PairingClaimed,
  );
}

const OWN_BYTES = crypto.getRandomValues(new Uint8Array(SCANNER_BYTES));

/** Asks the screen whose code this page was opened with to allow this device. */
export const askWithScan = (
  link: ScanLink,
  name: string,
  kind: DeviceKind,
): Promise<Answer<ScanAnswer>> =>
  sendScan(link, {
    name,
    kind,
    own: OWN_BYTES,
    sha256: async (bytes) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)),
    post: (body) => post(PAIRING_PATHS.scan, body, PairingScanned),
  });

const ENTRY_ID = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
  byte.toString(16).padStart(2, "0"),
).join("");

/** Pairs with a one-time code; when it is right, the key comes as a cookie, and to the page when `keep`. */
export function enterPairingCode(
  code: string,
  name: string,
  kind: DeviceKind,
  keep: "host" | null = null,
  frame: PageFrame = {},
): Promise<Answer<PairingCodeEntered>> {
  return post(
    PAIRING_PATHS.code,
    { code, entryId: ENTRY_ID, name, kind, ...(keep === null ? {} : { keep }), ...frame },
    PairingCodeEntered,
  );
}

/** How long the pairing screen waits for the computer's name before it goes on without one. */
export const MACHINE_WAIT_MS = 1_500;

/** The name of the computer this page is on, as the app knows it; null when it knows none or does not answer in time. */
export async function askMachine(): Promise<string | null> {
  const answer = await post(PAIRING_PATHS.machine, undefined, PairingMachine, MACHINE_WAIT_MS);
  return answer.ok ? answer.value.machine : null;
}

/** The one-time code a QR code's address carries (`/#pair=K7F3QX9M`); null when it carries none. */
export function codeFromAddress(hash: string): string | null {
  const code = new URLSearchParams(hash.slice(1)).get("pair");
  return code === null || code === "" ? null : code;
}

/**
 * Takes the one-time code a QR code's address carries out of the address (its other parts stay), so a paired device
 * that scans one shows a clean address; the pairing screen gets the code from the caller. A page in a frame takes none:
 * a QR code opens a page of its own, and a frame that loads `#pair=` must not use up a code (five wrong tries end it).
 */
export function takePairingCode(): string | null {
  if (window.parent !== window) return null;
  const code = codeFromAddress(window.location.hash);
  if (code !== null) dropFromAddress("pair");
  return code;
}

/** Takes a code to scan that another screen shows (`/#scan=…`) out of the address, as `takePairingCode` does. */
export function takeScan(): ScanLink | null {
  if (window.parent !== window) return null;
  const { origin, hash } = window.location;
  if (new URLSearchParams(hash.slice(1)).get("scan") === null) return null;
  dropFromAddress("scan");
  return readScanLink(`${origin}/${hash}`);
}

function dropFromAddress(name: string): void {
  const params = new URLSearchParams(window.location.hash.slice(1));
  params.delete(name);
  const rest = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}${rest.length > 0 ? `#${rest}` : ""}`,
  );
}
