/*
 * omp-app's service worker: the app's page from this device, the app's parts, and its own notifications (Web Push).
 *
 * The page: a load of the app (`/`, `/lite`) is answered from the page kept here, and the server's page is fetched
 * meanwhile and kept for the next load. Over a slow link the page cost a connection and a round trip before anything
 * (1.5 s of a 7.6 s reload on a link like the owner's from China, Dec 21). The page names the build's scripts, which
 * browsers keep for good.
 *
 * When the server's page names another build (an update), that build's files are fetched first, while the page that
 * loaded works on; only once they are all here is the new page kept and the page told (`omp-app:page-changed`,
 * `pageChanged.ts`). Told before, it reloaded into files still to come: 12 s of an empty window on the first load after
 * an update, over the owner's link (Dec 22). An open page that finds the server on another build asks for the same
 * (`omp-app:bring-page`) before it offers its person the reload.
 *
 * The parts a page loads later (Settings, the dashboard, the editor): one that the link loses on its way is fetched
 * again until it comes. Chromium keeps a script that failed as failed for as long as the page lives, so one drop left
 * that part of the app dead until the page was loaded again. An empty one is fetched anew: a server of before Dec 2026
 * that stopped (an update) while a script went out ended it as if whole, and the browser kept the empty file for good.
 *
 * Pushes: one shows at once (Safari takes the permission away from a page whose pushes show nothing); tapping it opens
 * the app at the chat it names: an open window of the app is brought forward and told to open the chat, else the app
 * opens at `/#chat=<id>` (`workspace/linkChat.ts`). On an iPhone this is the only way a notification opens the Home
 * Screen app: a link from another app opens the browser.
 */
const PAGES = "omp-app-pages-v1";
/** The app's pages, by path; each is the same file, kept under its own path for its own headers (the lite view's). */
const PAGE_PATHS = new Set(["/", "/index.html", "/lite"]);
/** A build's files as its page names them: its scripts, what they load first, and its styles. */
const FILE = /\/assets\/[A-Za-z0-9_.-]+\.(?:js|css)/g;
/** A page that came slower than this came over a far link: there an update's files wait for the page's own first work. */
const NEAR_MS = 400;
const AFTER_OPEN_MS = 8_000;
/** How long a part of the app is fetched again: a browser ends a worker's answer that takes over five minutes. */
const PART_WITHIN_MS = 4 * 60_000;
/** The files the page given last names itself: the browser loads those with it, and keeps their compiled code. */
let ownFiles = new Set();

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
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (PAGE_PATHS.has(url.pathname)) event.respondWith(page(event, url.pathname));
  } else if (url.pathname.startsWith("/assets/") && !ownFiles.has(url.pathname))
    event.respondWith(part(request));
});

/** A part of the app, whole: again, a little later each time, after a link lost before its last byte. */
async function part(request) {
  const until = Date.now() + PART_WITHIN_MS;
  const how = {};
  for (let wait = 250; ; wait = Math.min(wait * 2, 4_000)) {
    try {
      const answer = await fetch(request, how);
      if (!answer.ok) return answer;
      const type = answer.headers.get("content-type");
      const body = await answer.blob();
      if (body.size > 0 || Date.now() + wait > until)
        return new Response(body, type === null ? {} : { headers: { "content-type": type } });
      how.cache = "reload";
    } catch (failure) {
      if (Date.now() + wait > until) throw failure;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

const filesOf = (html) => [...new Set(html.match(FILE) ?? [])];

/** Only the page itself: never an error, a redirect or a sign-in page of something in front of the server. */
const isPage = (answer) =>
  answer.status === 200 && (answer.headers.get("content-type") ?? "").includes("text/html");

const keyOf = (path) => new URL(path === "/index.html" ? "/" : path, self.location.origin).href;

/** The page kept for `path` at once, the server's kept for next time; the server's at once when none is kept. */
async function page(event, path) {
  const cache = await caches.open(PAGES);
  const key = keyOf(path);
  const kept = await cache.match(key);
  const askedAt = Date.now();
  const served = fetch(event.request);
  const files = kept === undefined ? [] : filesOf(await kept.clone().text());
  if (kept === undefined || !(await filesHere(files))) {
    const answer = await served;
    if (isPage(answer)) {
      ownFiles = new Set(filesOf(await answer.clone().text()));
      event.waitUntil(cache.put(key, answer.clone()));
    }
    return answer;
  }
  ownFiles = new Set(files);
  event.waitUntil(
    served
      .then(async (answer) => {
        if (!(await keepServed(cache, key, answer, files, askedAt))) return;
        const loaded = await self.clients.get(event.resultingClientId);
        loaded?.postMessage({ type: "omp-app:page-changed" });
      })
      // A file that did not come: the kept page stays, and the next load tries again.
      .catch(() => undefined),
  );
  return kept;
}

/** Keeps the server's page, another build's only once all its files are here; whether it was another's. */
async function keepServed(cache, key, answer, files, askedAt) {
  if (!isPage(answer)) return false;
  const servedFiles = filesOf(await answer.clone().text());
  const another = servedFiles.join() !== files.join();
  if (another) {
    if (Date.now() - askedAt > NEAR_MS)
      await new Promise((resolve) => setTimeout(resolve, AFTER_OPEN_MS));
    await Promise.all(servedFiles.map(fetchFile));
  }
  await cache.put(key, answer);
  return another;
}

self.addEventListener("message", (event) => {
  const { type, path } = event.data ?? {};
  if (type !== "omp-app:bring-page" || !PAGE_PATHS.has(path)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PAGES);
      const key = keyOf(path);
      const askedAt = Date.now();
      const answer = await fetch(key, { cache: "no-store" });
      const kept = await cache.match(key);
      const files = kept === undefined ? [] : filesOf(await kept.text());
      await keepServed(cache, key, answer, files, askedAt);
      event.source?.postMessage({ type: "omp-app:page-changed" });
    })().catch(() => undefined),
  );
});

/** Fetches one of a build's files into the browser's own cache, to its last byte; one it kept empty, anew. */
async function fetchFile(file) {
  for (const cache of ["default", "reload"]) {
    const answer = await fetch(file, { cache });
    if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
    if ((await answer.arrayBuffer()).byteLength > 0) return;
  }
  throw new Error(`${file}: empty`);
}

/**
 * Whether the browser still holds the files a kept page names: the server serves only its own build's, so a page whose
 * files the browser let go would stay empty. One that cannot say counts as holding them.
 */
async function filesHere(files) {
  const here = await Promise.all(
    files.map(async (file) => {
      let request;
      try {
        request = new Request(file, { cache: "only-if-cached", mode: "same-origin" });
      } catch {
        return true;
      }
      return fetch(request).then(
        (answer) => answer.ok,
        () => false,
      );
    }),
  );
  return here.every(Boolean);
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
