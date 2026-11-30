import { registerPlugin } from "@capacitor/core";

/**
 * The iPhone app (#112): this page runs inside omp's iOS app, which carries the app's pages itself (Capacitor serves them
 * from `capacitor://localhost`), so the server is not this page's origin. The app keeps the paired server's address and
 * its device key in the iPhone's Keychain (the `OmpVault` plugin in `apps/ios`), and the page connects there with the key:
 * the server takes this origin's pairing and device keys, never the launch token (`NATIVE_APP_ORIGINS`).
 */

/** The server a paired app opens: its address (`https://…`) and the device key it was given. */
export interface NativeServer {
  readonly origin: string;
  readonly key: string;
}

/** The app's Keychain store (`apps/ios/ios/App/App/OmpVault.swift`). */
interface VaultPlugin {
  get(): Promise<{ readonly origin?: string; readonly key?: string }>;
  set(server: NativeServer): Promise<void>;
  /** Drops the key; the address stays, so pairing again needs only a new code. */
  forgetKey(): Promise<void>;
}

const IN_APP = typeof window !== "undefined" && window.location.protocol === "capacitor:";

const Vault = IN_APP ? registerPlugin<VaultPlugin>("OmpVault") : null;

/** The server's address as typed or pasted: `https://host` from a pairing link, a bare host, or an address with a path. */
export function serverOriginOf(typed: string): string | null {
  const text = typed.trim();
  if (text === "") return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The one-time code a pasted pairing link carries (`…/#pair=<code>`), or null. */
export function pairingCodeOf(typed: string): string | null {
  const hash = typed.trim().split("#")[1];
  return hash === undefined ? null : new URLSearchParams(hash).get("pair");
}

export const nativeApp =
  Vault === null
    ? null
    : {
        /** The paired server, or null before pairing (or once its key was dropped). */
        async server(): Promise<NativeServer | null> {
          const kept = await Vault.get().catch(() => ({ origin: undefined, key: undefined }));
          return kept.origin && kept.key ? { origin: kept.origin, key: kept.key } : null;
        },
        /** The address paired with last, to offer again on the pairing screen. */
        async lastOrigin(): Promise<string | null> {
          const kept = await Vault.get().catch(() => ({ origin: undefined }));
          return kept.origin ?? null;
        },
        keep: (server: NativeServer): Promise<void> => Vault.set(server),
        forgetKey: (): Promise<void> => Vault.forgetKey().catch(() => undefined),
      };
