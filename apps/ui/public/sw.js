/*
 * omp-app's service worker: the app's page and its files from this device, and its own notifications (Web Push).
 *
 * The page: a load of the app (`/`, `/lite`) is answered from the page kept here, and the server's page is fetched
 * meanwhile and kept for the next load. Over a slow link the page cost a connection and a round trip before anything
 * (1.5 s of a 7.6 s reload on a cross-border link, Dec 21).
 *
 * Its files (scripts and styles, and the parts loaded later: Settings, the dashboard, the editor) are kept here too, not
 * left to the browser's own cache: the desktop app's window (WebKitGTK) fetched all of them again at every reload, and
 * asked its cache for them over the network. On the owner's line the window stood still for 30 to 110 s, and for good
 * when its connection to the server had died unnoticed (5 of 16 reloads from Dec 18 to 23). A file's name changes with
 * its content, so one kept is right for good. Nothing of a load waits for the network once the build is here whole.
 *
 * When the server's page names another build (an update), that build's files are fetched first, while the page that
 * loaded works on; only once they are all here is the new page kept and the page told (`omp-app:page-changed`,
 * `pageChanged.ts`). Told before, it reloaded into files still to come: 12 s of an empty window on the first load after
 * an update, over the owner's link (Dec 22). An open page that finds the server on another build asks for the same
 * (`omp-app:bring-page`) before it offers its person the reload; each page asks a while after its load that its own
 * build is here whole (`omp-app:keep-page`).
 *
 * A file that the link loses on its way is fetched again until it comes, and so is one that whatever stands in front of a
 * server that restarts (an update) answers for with an error. Chromium and WebKitGTK keep a script that failed as failed
 * for as long as the page lives, so one drop left that part of the app dead until the page was loaded again. An empty one
 * is fetched anew: a server of before Dec 2026 that stopped (an update) while a script went out ended it as if whole, and
 * the browser kept the empty file for good.
 *
 * A newer worker than this one waits for a page's word (`omp-app:take-over`) before it takes over: WebKit ends the one
 * before it there and then, with the files it still owes, and the part of the app that waited for one was dead as above.
 * A page gives it while no window of the app has a part on its way (`parts.ts`).
 *
 * Pushes: one shows at once (Safari takes the permission away from a page whose pushes show nothing); tapping it opens
 * the app at the chat it names: an open window of the app is brought forward and told to open the chat, else the app
 * opens at `/#chat=<id>` (`workspace/linkChat.ts`). On an iPhone this is the only way a notification opens the Home
 * Screen app: a link from another app opens the browser.
 */
const PAGES = "omp-app-pages-v1";
const FILES = "omp-app-files-v1";
/** The pages keep pictures here themselves (`links/textPictures.ts`). */
const PICTURES = "omp-app-pictures-v1";
/** The app's pages, by path; each is the same file, kept under its own path for its own headers (the lite view's). */
const PAGE_PATHS = new Set(["/", "/index.html", "/lite"]);
/** A build's files as its page names them: its scripts, what they load first, and its styles. */
const FILE = /\/assets\/[A-Za-z0-9_.-]+\.(?:js|css)/g;
/** The build a kept file was fetched for, by its page's entry script: those of older builds go. */
const BUILD = "x-omp-build";
/** A page that came slower than this came over a far link: there an update's files wait for the page's own first work. */
const NEAR_MS = 400;
const AFTER_OPEN_MS = 8_000;
/** How long a file is fetched again: a browser ends a worker's answer that takes over five minutes. */
const FILE_WITHIN_MS = 4 * 60_000;
/** With files missing, the server's page is waited for this long; then the kept one shows, and its files come as they can. */
const PAGE_WITHIN_MS = 5_000;
/** The build of the page given last. */
let build = "";
/** When each page kept was asked for: an answer long on its way must not take a newer one's place. */
const askedFor = new Map();

self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      // Caches of other versions of this worker.
      for (const name of await caches.keys())
        if (![PAGES, FILES, PICTURES].includes(name)) await caches.delete(name);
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
  } else if (url.pathname.startsWith("/assets/")) event.respondWith(file(url.pathname));
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const filesOf = (html) => [...new Set(html.match(FILE) ?? [])];
const buildOf = (files) => files.find((name) => /\/index-[^/]*\.js$/.test(name)) ?? "";
const addressOf = (path) => new URL(path, self.location.origin).href;
const keyOf = (path) => addressOf(path === "/index.html" ? "/" : path);

/** The files on their way, by path: asked for twice, one comes once. */
const coming = new Map();

/** One of the app's files: the one kept here, else the server's, which is then kept for `forBuild` (the page's own). */
async function file(path, forBuild) {
  const kept = await (await caches.open(FILES)).match(addressOf(path));
  if (kept !== undefined) return kept;
  let answer = coming.get(path);
  if (answer === undefined) {
    answer = fetched(path, forBuild).finally(() => coming.delete(path));
    coming.set(path, answer);
  }
  return (await answer).clone();
}

/** The server's file, whole: again, a little later each time, after a link lost before its last byte. */
async function fetched(path, forBuild) {
  const until = Date.now() + FILE_WITHIN_MS;
  const how = {};
  for (let pause = 250; ; pause = Math.min(pause * 2, 4_000)) {
    try {
      const answer = await fetch(addressOf(path), how);
      const last = Date.now() + pause > until;
      if (!answer.ok && (answer.status < 500 || last)) return answer;
      const body = answer.ok ? await answer.blob() : new Blob();
      if (body.size > 0 || last) {
        const type = answer.headers.get("content-type");
        const headers = {
          [BUILD]: forBuild ?? (await buildNow()),
          ...(type === null ? {} : { "content-type": type }),
        };
        // A full disk keeps nothing, and the app runs all the same.
        if (body.size > 0) await keepFile(path, new Response(body, { headers })).catch(() => {});
        return new Response(body, { headers });
      }
      how.cache = "reload";
    } catch (failure) {
      if (Date.now() + pause > until) throw failure;
    }
    await wait(pause);
  }
}

const keepFile = async (path, answer) => (await caches.open(FILES)).put(addressOf(path), answer);

/** The build of the page given last; for a worker started again since, the kept page's. */
async function buildNow() {
  if (build !== "") return build;
  const kept = await (await caches.open(PAGES)).match(keyOf("/"));
  return kept === undefined ? "" : buildOf(filesOf(await kept.text()));
}

/** Only the page itself: never an error, a redirect or a sign-in page of something in front of the server. */
const isPage = (answer) =>
  answer.status === 200 && (answer.headers.get("content-type") ?? "").includes("text/html");

/** The page kept for `path` at once, the server's kept for next time; the server's at once when none is kept whole. */
async function page(event, path) {
  const cache = await caches.open(PAGES);
  const key = keyOf(path);
  const kept = await cache.match(key);
  const askedAt = Date.now();
  const served = fetch(event.request);
  const files = kept === undefined ? [] : filesOf(await kept.clone().text());
  if (kept === undefined || !(await allHere(files))) {
    const answer = await (kept === undefined
      ? served
      : Promise.race([served.catch(() => undefined), wait(PAGE_WITHIN_MS)]));
    if (answer === undefined) {
      build = buildOf(files);
      return kept;
    }
    if (isPage(answer)) {
      build = buildOf(filesOf(await answer.clone().text()));
      event.waitUntil(keepPage(cache, key, answer.clone(), askedAt));
    }
    return answer;
  }
  build = buildOf(files);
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

/** Keeps a page for the next load, unless one asked for later is kept already. */
async function keepPage(cache, key, answer, askedAt) {
  if (askedAt < (askedFor.get(key) ?? 0)) return;
  askedFor.set(key, askedAt);
  await cache.put(key, answer);
}

/** Keeps the server's page once all its files are here; whether the page kept then is another build's than `files`. */
async function keepServed(cache, key, answer, files, askedAt) {
  if (!isPage(answer)) return false;
  const served = filesOf(await answer.clone().text());
  if (!(await allHere(served))) {
    if (Date.now() - askedAt > NEAR_MS) await wait(AFTER_OPEN_MS);
    await Promise.all(
      served.map(async (name) => {
        const got = await file(name, buildOf(served));
        if (!got.ok) throw new Error(`${name}: ${got.status}`);
      }),
    );
  }
  await keepPage(cache, key, answer, askedAt);
  const now = filesOf(await (await cache.match(key)).text());
  if (now.join() === files.join()) return false;
  await letGo(cache, files);
  return true;
}

/** Whether all of a page's files are here. */
async function allHere(files) {
  const cache = await caches.open(FILES);
  const here = await Promise.all(files.map((name) => cache.match(addressOf(name))));
  return here.every((kept) => kept !== undefined);
}

/**
 * Lets the files of older builds go: all but those the kept pages name, those of the page kept before (`before`: an open
 * page still runs it), and the parts loaded for one of these.
 */
async function letGo(pages, before) {
  const named = new Set(before);
  const builds = new Set([buildOf(before)]);
  for (const request of await pages.keys()) {
    const files = filesOf((await (await pages.match(request))?.text()) ?? "");
    builds.add(buildOf(files));
    for (const name of files) named.add(name);
  }
  const cache = await caches.open(FILES);
  for (const request of await cache.keys()) {
    if (named.has(new URL(request.url).pathname)) continue;
    const kept = await cache.match(request);
    if (!builds.has(kept?.headers.get(BUILD) ?? "")) await cache.delete(request);
  }
}

self.addEventListener("message", (event) => {
  const { type, path } = event.data ?? {};
  if (type === "omp-app:take-over") event.waitUntil(self.skipWaiting());
  const keep = type === "omp-app:keep-page";
  if ((!keep && type !== "omp-app:bring-page") || !PAGE_PATHS.has(path)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PAGES);
      const key = keyOf(path);
      const kept = await cache.match(key);
      const files = kept === undefined ? [] : filesOf(await kept.text());
      if (keep && kept !== undefined && (await allHere(files))) return;
      const askedAt = Date.now();
      const answer = await fetch(key, { cache: "no-store" });
      const another = await keepServed(cache, key, answer, files, askedAt);
      if (!keep || (another && kept !== undefined))
        event.source?.postMessage({ type: "omp-app:page-changed" });
    })().catch(() => undefined),
  );
});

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
      // One a chat: a newer one takes the older one's place, and is a new one all the same. Browsers put it there without a
      // sound otherwise, a question over a "Complete" nobody had looked at yet.
      ...(typeof message.tag === "string" ? { tag: message.tag, renotify: true } : {}),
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
