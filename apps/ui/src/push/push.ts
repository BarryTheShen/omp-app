import type { AppClient } from "@omp-app/client";
import { PushPort, ThreadId } from "@omp-app/contracts";
import { useEffect } from "react";
import { letNewerTakeOver } from "../parts";

/**
 * The app's own notifications on this device (Web Push, `public/sw.js`). Pushes need a secure page, a service worker and
 * the Push API: an iPhone has them only in the Home Screen app (iOS 16.4 and later), not in Safari's tabs; the desktop
 * window's WebKitGTK has none (it raises its own notifications, `desktop/notify.ts`).
 */
export function pushSupported(): boolean {
  return (
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** On an iPhone or iPad outside the Home Screen app, where pushes need the app on the Home Screen first. */
export function needsHomeScreen(): boolean {
  const apple = /iPhone|iPad/.test(navigator.userAgent);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    matchMedia("(display-mode: standalone)").matches;
  return apple && !standalone;
}

/** The page's own first work goes first; then its worker sees to it that the build it runs is on this device whole. */
const KEEP_AFTER_MS = 10_000;

/**
 * The service worker, registered once the page has loaded: it answers the app's loads with the page and the files kept on
 * this device (`public/sw.js`) wherever a worker can run, and handles pushes where they exist.
 */
export function registerWorker(): void {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return;
  const workers = navigator.serviceWorker;
  const keep = (): void => {
    window.setTimeout(() => {
      workers.controller?.postMessage({ type: "omp-app:keep-page", path: location.pathname });
    }, KEEP_AFTER_MS);
  };
  // A worker that takes over (the first one, or a newer one) knows nothing of this page yet.
  workers.addEventListener("controllerchange", keep);
  if (workers.controller !== null) keep();
  const register = (): void => {
    void workers
      .register("/sw.js")
      .then(letNewerTakeOver)
      .catch(() => undefined);
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/** What this device is called in Settings' list. */
export function deviceName(): string {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return "Android";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "Browser";
  const system = /Mac OS X/.test(agent)
    ? "Mac"
    : /Windows/.test(agent)
      ? "Windows"
      : /Linux/.test(agent)
        ? "Linux"
        : "";
  return system === "" ? browser : `${browser} on ${system}`;
}

/** This device's subscription, if it has one. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/**
 * Turns this device's notifications on: called straight from the tap (the system asks only then), it asks for the
 * permission, subscribes with the server's key and hands the server the subscription.
 */
export async function enablePush(client: AppClient): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notifications are off for this app in the system's settings."
        : "Notifications were not allowed.",
    );
  }
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const { publicKey } = await client.port(PushPort).key({});
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: Uint8Array.from(
        atob(publicKey.replaceAll("-", "+").replaceAll("_", "/")),
        (char) => char.charCodeAt(0),
      ),
    }));
  await hand(client, subscription);
}

async function hand(client: AppClient, subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON();
  await client.port(PushPort).subscribe({
    endpoint: subscription.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
    device: deviceName(),
  });
  localStorage.setItem(HANDED, "2");
}

/** Until Dec 23 2026 the server did not keep whose a subscription is, and a removed device kept its notifications: one
 *  made before is handed over once more. */
const HANDED = "omp-app.push-handed";
async function handAgain(client: AppClient): Promise<void> {
  // Without the permission there is none (and WebKit's test build ends the page on being asked).
  if (!pushSupported() || Notification.permission !== "granted") return;
  if (localStorage.getItem(HANDED) !== null) return;
  const subscription = await currentSubscription();
  if (subscription !== null) await hand(client, subscription);
}

/** Turns this device's notifications off: the server forgets it and the subscription ends. */
export async function disablePush(client: AppClient): Promise<void> {
  const subscription = await currentSubscription();
  if (subscription === null) return;
  await client.port(PushPort).unsubscribe({ endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

/** A notification tapped while the app is open: the worker asks the page to open the chat it names. */
export function useNotificationOpens(client: AppClient, open: (chat: ThreadId) => void): void {
  useEffect(() => {
    const later = setTimeout(() => void handAgain(client).catch(() => undefined), 20_000);
    return () => clearTimeout(later);
  }, [client]);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as { type?: unknown; chat?: unknown } | null;
      if (data?.type !== "omp-app:open-chat") return;
      const chat = ThreadId.safeParse(data.chat);
      if (chat.success) open(chat.data);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [open]);
}
