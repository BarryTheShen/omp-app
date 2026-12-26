/**
 * What a device sends once it scanned a code that another screen shows, the same for the web page and the phone app: each
 * has its own way to the server, its own SHA-256 and its own random bytes.
 */
import {
  type DeviceKind,
  type PairingScan,
  type PairingScanned,
  type ScanLink,
  type Sha256,
  scanOf,
} from "@omp-app/contracts";

/** A route's answer, or why there is none: the server's own words when it gave them. */
export type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** What a scanned code came to: a request that waits for its screen's Allow, or why there is none. */
export type ScanAnswer =
  | {
      readonly status: "waiting";
      readonly requestId: string;
      /** The device's own bytes, which collect the key (`PairingClaim.scanner`). */
      readonly scanner: string;
      /** The six digits both screens show. */
      readonly number: string;
    }
  | { readonly status: "expired" | "twice" };

export interface ScanningDevice {
  readonly name: string;
  readonly kind: DeviceKind;
  /** 32 random bytes, the same for every try: one whose answer was lost would else count as a second device. */
  readonly own: Uint8Array;
  readonly sha256: Sha256;
  /** Posts to `PAIRING_PATHS.scan` of the server the code names. */
  readonly post: (body: PairingScan) => Promise<Answer<PairingScanned>>;
}

/** Asks the screen that shows the code to allow this device; goes on only with the server that made the code. */
export async function sendScan(
  link: ScanLink,
  { name, kind, own, sha256, post }: ScanningDevice,
): Promise<Answer<ScanAnswer>> {
  const { sends, expects, scanner, number } = await scanOf(sha256, link, own);
  const answer = await post({ ...sends, name, kind });
  if (!answer.ok) return answer;
  const { value } = answer;
  if (value.status !== "waiting") return { ok: true, value };
  if (value.proof !== expects)
    return { ok: false, message: "This is not the server that showed the code." };
  return { ok: true, value: { status: "waiting", requestId: value.requestId, scanner, number } };
}
