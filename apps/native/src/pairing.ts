/**
 * Pairing with a server, from no page of its own: the requests carry the server's own address as their Origin, which
 * the server takes as its own page's (React Native's fetch sends no Origin of its own), and ask for the key in the
 * answer (`keep: "host"`), as the app keeps no cookie: the key goes into the Keychain (`saved.ts`).
 */
import {
  type DeviceKind,
  PAIRING_PATHS,
  PairingAsked,
  PairingClaimed,
  PairingCodeEntered,
  PairingScanned,
  type ScanLink,
  type Sha256,
} from "@omp-app/contracts";
import { type Answer, type ScanAnswer, sendScan } from "../../ui/src/pairing/scan";

interface Checks<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/** The kind the server lists this app under: the iPhone app's, until the trial ends. */
const KIND: DeviceKind = "iphone-app";

/** How long one pairing request may take before the app says the server could not be reached. */
const REQUEST_MS = 15_000;

/**
 * The server's origin from what was typed: `https://` added when no scheme was given, any path dropped. Null when it is
 * no web address.
 */
export function serverOrigin(typed: string): string | null {
  const trimmed = typed.trim();
  if (trimmed.length === 0) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

async function post<T>(
  origin: string,
  path: string,
  body: unknown,
  schema: Checks<T>,
): Promise<Answer<T>> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_MS);
  let response: Response;
  try {
    response = await fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
  } catch {
    return { ok: false, message: "The server could not be reached." };
  } finally {
    clearTimeout(timer);
  }
  const value: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = (value as { error?: unknown } | undefined)?.error;
    return {
      ok: false,
      message: typeof error === "string" ? error : `The server answered ${response.status}.`,
    };
  }
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: "The server answered in a way this app does not know." };
}

/** Asks the paired devices to allow this one: the request's secret and the 6 digits to show. */
export function askToPair(origin: string, name: string): Promise<Answer<PairingAsked>> {
  return post(origin, PAIRING_PATHS.ask, { name, kind: KIND }, PairingAsked);
}

/** Asks the screen whose code was scanned to allow this one; `own` are this launch's random bytes. */
export function askWithScan(
  link: ScanLink,
  name: string,
  own: Uint8Array,
  sha256: Sha256,
): Promise<Answer<ScanAnswer>> {
  return sendScan(link, {
    name,
    kind: KIND,
    own,
    sha256,
    post: (body) => post(link.origin, PAIRING_PATHS.scan, body, PairingScanned),
  });
}

/** Whether the request was answered; when it was allowed, the answer holds the key. After a scan, `scanner` collects it. */
export function claimPairing(
  origin: string,
  requestId: string,
  scanner?: string,
): Promise<Answer<PairingClaimed>> {
  return post(
    origin,
    PAIRING_PATHS.claim,
    { requestId, keep: "host", ...(scanner === undefined ? {} : { scanner }) },
    PairingClaimed,
  );
}

/** Pairs with a one-time code (`omp-app pair`, or Settings → Devices); when it is right, the answer holds the key. */
export function enterPairingCode(
  origin: string,
  code: string,
  name: string,
): Promise<Answer<PairingCodeEntered>> {
  return post(
    origin,
    PAIRING_PATHS.code,
    { code: code.trim(), name, kind: KIND, keep: "host" },
    PairingCodeEntered,
  );
}
