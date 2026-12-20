/*
 * omp-app's service worker: the app's page from this device, and the app's own notifications (Web Push).
 *
 * The page: a load of the app (`/`, `/lite`) is answered from the page kept here, and the server's page is fetched
 * meanwhile and kept for the next load. Over a slow link the page cost a connection and a round trip before anything
 * (1.5 s of a 7.6 s reload on a link like the owner's from China, Dec 21). The page names the build's scripts, which
 * browsers keep for good. When the server's page names another build (an update), the page that loaded is told
 * (`omp-app:page-changed`, `pageChanged.ts`): it reloads at once if it just loaded, else offers the reload.
 *
 * Pushes: one shows at once (Safari takes the permission away from a page whose pushes show nothing); tapping it opens
 * the app at the chat it names: an open window of the app is brought forward and told to open the chat, else the app
 * opens at `/#chat=<id>` (`workspace/linkChat.ts`). On an iPhone this is the only way a notification opens the Home
 * Screen app: a link from another app opens the browser.
 */
const PAGES = "omp-app-pages-v1";
/** The app's pages, by path; each is the same file, kept under its own path for its own headers (the lite view's). */
const PAGE_PATHS = new Set(["/", "/index.html", "/lite"]);
/** The entry script a page names (`update.ts` `entryScriptOf`). */
const ENTRY = /\/assets\/index-[A-Za-z0-9_-]+\.js/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      // Caches of other versions of this worker.
      for (const name of await caches.keys()) if (name !== PAGES) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !PAGE_PATHS.has(url.pathname)) return;
  event.respondWith(page(event, url.pathname === "/index.html" ? "/" : url.pathname));
});

/** The page kept for `path` at once, the server's kept for next time; the server's at once when none is kept. */
async function page(event, path) {
  const cache = await caches.open(PAGES);
  const key = new URL(path, self.location.origin).href;
  const kept = await cache.match(key);
  const served = fetch(event.request).then(async (answer) => {
    // Only the page itself: never an error, a redirect or a sign-in page of something in front of the server.
    if (answer.status === 200 && (answer.headers.get("content-type") ?? "").includes("text/html"))
      await cache.put(key, answer.clone());
    return answer;
  });
  if (kept === undefined) return served;
  const keptEntry = ENTRY.exec(await kept.clone().text())?.[0] ?? null;
  event.waitUntil(
    served
      .then(async (answer) => {
        if (answer.status !== 200) return;
        const entry = ENTRY.exec(await answer.text())?.[0] ?? null;
        if (entry === null || entry === keptEntry) return;
        const loaded = await self.clients.get(event.resultingClientId);
        loaded?.postMessage({ type: "omp-app:page-changed" });
      })
      .catch(() => undefined),
  );
  return kept;
}

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = { body: event.data ? event.data.text() : "" };
  }
  const title =
    typeof message.title === "string" && message.title !== "" ? message.title : "omp app";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof message.body === "string" ? message.body : "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      ...(typeof message.tag === "string" ? { tag: message.tag } : {}),
      data: { chat: message.chat ?? null, path: message.path ?? null },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { chat, path } = event.notification.data ?? {};
  const target = new URL(
    typeof chat === "string"
      ? `/#chat=${encodeURIComponent(chat)}`
      : typeof path === "string"
        ? path
        : "/",
    self.location.origin,
  ).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((each) => new URL(each.url).origin === self.location.origin);
      if (open !== undefined) {
        await open.focus();
        if (typeof chat === "string") open.postMessage({ type: "omp-app:open-chat", chat });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
