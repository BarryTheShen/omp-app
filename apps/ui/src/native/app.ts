import { type PluginListenerHandle, registerPlugin } from "@capacitor/core";
import { startNativeKeyboard } from "./keyboard";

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
  /** The server's pages (`OmpPages.swift`): downloaded and checked unless they are the running ones; never rejects. */
  takePages(asked: { origin: string; running: string }): Promise<NativePages>;
  /** Opens a downloaded build now and at every launch; it must confirm its start within 30 s. */
  openPages(asked: { build: string }): Promise<void>;
  /** The running pages started: they stay, and other downloaded builds go. */
  confirmPages(): Promise<void>;
  /** A file the page made, offered in the share sheet (Save to Files, AirDrop, other apps); `shared` once it closes. */
  shareFile(file: { name: string; base64: string }): Promise<{ readonly shared: boolean }>;
  /** Workbench's list changed: the app reads the glance again for its widget and the watch (`WatchRelay.swift`). */
  refreshGlance(): Promise<void>;
  /** A tap on the widget opened `ompapp://thread/<id>?chat=<chat>`. */
  addListener(
    event: "openThread",
    listener: (opened: { readonly thread: string; readonly chat?: string }) => void,
  ): Promise<PluginListenerHandle>;
}

/**
 * What the app did with the server's pages: the same as the running ones, a build ready to open, a server that lists
 * none (older than the app's pages), or why it could not take them.
 */
export type NativePages =
  | { readonly state: "same"; readonly build: string }
  | { readonly state: "staged"; readonly build: string }
  | { readonly state: "unlisted" }
  | { readonly state: "failed"; readonly reason: string };

const IN_APP = typeof window !== "undefined" && window.location.protocol === "capacitor:";

const Vault = IN_APP ? registerPlugin<VaultPlugin>("OmpVault") : null;

if (IN_APP) startNativeKeyboard();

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
        takePages: (origin: string, running: string): Promise<NativePages> =>
          Vault.takePages({ origin, running }).catch(
            (error: unknown): NativePages => ({ state: "failed", reason: String(error) }),
          ),
        openPages: (build: string): Promise<void> => Vault.openPages({ build }),
        confirmPages: (): Promise<void> => Vault.confirmPages().catch(() => undefined),
        /** A file the page made (a download, an image or PDF opened), in the share sheet. */
        async shareFile(blob: Blob, name: string): Promise<void> {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = "";
          for (let at = 0; at < bytes.length; at += 0x8000)
            binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
          await Vault.shareFile({ name, base64: btoa(binary) });
        },
        /** Workbench's list changed: the widget and the watch get a new glance (an app from before them: nothing). */
        refreshGlance: (): Promise<void> => Vault.refreshGlance().catch(() => undefined),
        /** A thread the widget opened; returns how to stop listening. */
        onOpenThread(open: (thread: string, chat: string | null) => void): () => void {
          const handle = Vault.addListener("openThread", (opened) =>
            open(opened.thread, opened.chat ?? null),
          );
          return () => void handle.then((each) => each.remove()).catch(() => undefined);
        },
      };

/**
 * Opens a file the page made (a `blob:` address) as a browser opens it in a new tab. The iPhone app has no tabs and hands
 * such an address to iOS, which cannot open it: there it goes to the share sheet instead.
 */
export function openMadeFile(url: string, name: string): void {
  const app = nativeApp;
  if (app === null) {
    window.open(url, "_blank", "noopener");
    return;
  }
  void fetch(url)
    .then((answer) => answer.blob())
    .then((blob) => app.shareFile(blob, name))
    .catch(() => undefined);
}
