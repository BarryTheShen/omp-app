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
} from "@omp-app/contracts";
import type { PageFrame } from "./framed-by";

/** What a contracts schema offers that this file uses: a checked parse. */
interface Checks<T> {
  safeParse(
    value: unknown,
  ): { readonly success: true; readonly data: T } | { readonly success: false };
}

/** A route's answer, or why there is none: the server's own words when it gave them. */
export type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** The server the pairing routes are asked: this page's own origin, or the address typed in the iPhone app. */
let pairingServer = "";

/** Asks `origin`'s pairing routes from now on (the iPhone app, whose page is not the server's). */
export function pairWith(origin: string): void {
  pairingServer = origin;
}

async function post<T>(
  path: string,
  body: unknown,
  schema: Checks<T>,
  timeoutMs?: number,
): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(`${pairingServer}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      // Another origin's answer brings no cookie to keep: its key comes in the answer (`keep: "host"`).
      credentials: pairingServer === "" ? "same-origin" : "omit",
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

/** Whether the request was answered; when it was allowed, the key comes as a cookie, and to the page when `keep`. */
export function claimPairing(
  requestId: string,
  keep: "host" | null = null,
): Promise<Answer<PairingClaimed>> {
  return post(
    PAIRING_PATHS.claim,
    { requestId, ...(keep === null ? {} : { keep }) },
    PairingClaimed,
  );
}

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
    { code, name, kind, ...(keep === null ? {} : { keep }), ...frame },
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
  if (code === null) return null;
  const params = new URLSearchParams(window.location.hash.slice(1));
  params.delete("pair");
  const rest = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}${rest.length > 0 ? `#${rest}` : ""}`,
  );
  return code;
}
