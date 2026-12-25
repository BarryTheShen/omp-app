import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * The service worker's page and files (`public/sw.js`), run with fakes of what a browser gives a worker: a load is
 * answered with the kept page and files, without the network, and an update's files come before its page takes the kept
 * one's place.
 */
const SOURCE = readFileSync(fileURLToPath(new URL("../public/sw.js", import.meta.url)), "utf8");
const ORIGIN = "https://app.example";
const PAGE = `${ORIGIN}/`;
const PAGES = "omp-app-pages-v1";
const FILES = "omp-app-files-v1";

const html = (build: string, vendor = "v1") =>
  `<script type="module" src="/assets/index-${build}.js"></script><link href="/assets/vendor-${vendor}.js"><link href="/assets/index-${build}.css">`;
const pageOf = (build: string) =>
  new Response(html(build), { headers: { "content-type": "text/html;charset=utf-8" } });

/** A worker with `kept` as its page and `here` as its files (all for that build), and a server whose page is `served`. */
function worker(options: {
  kept?: string;
  served: string;
  pageMs?: number;
  here?: readonly string[];
}) {
  const stores = new Map<string, Map<string, Response>>();
  const store = (name: string): Map<string, Response> => {
    const found = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, found);
    return found;
  };
  const fileFor = (path: string, build: string) =>
    store(FILES).set(
      ORIGIN + path,
      new Response(`${path} kept`, { headers: { "x-omp-build": `/assets/index-${build}.js` } }),
    );
  if (options.kept !== undefined) store(PAGES).set(PAGE, pageOf(options.kept));
  for (const path of options.here ?? []) fileFor(path, options.kept ?? options.served);
  const served = { build: options.served };
  let pageMs = options.pageMs ?? 20;
  const asked: string[] = [];
  /** Each file asked of the server, until the test answers it. */
  const files = new Map<string, (answer: Response) => void>();
  const told: unknown[] = [];
  let tookOver = 0;
  const handlers = new Map<string, (event: unknown) => void>();
  const urlOf = (what: string | { url: string }) => (typeof what === "string" ? what : what.url);
  const cacheOf = (name: string) => ({
    match: async (key: string | { url: string }) => store(name).get(urlOf(key))?.clone(),
    put: async (key: string | { url: string }, answer: Response) =>
      void store(name).set(urlOf(key), answer),
    delete: async (key: string | { url: string }) => store(name).delete(urlOf(key)),
    keys: async () => [...store(name).keys()].map((url) => ({ url })),
  });
  const fetchFake = async (
    what: string | { url: string },
    how: { cache?: string } = {},
  ): Promise<Response> => {
    const url = urlOf(what).replace(`${ORIGIN}/assets`, "/assets");
    asked.push(how.cache === "reload" ? `${url} reload` : url);
    if (url === PAGE) {
      const build = served.build;
      await new Promise((resolve) => setTimeout(resolve, pageMs));
      return pageOf(build);
    }
    return new Promise((resolve) => files.set(url, resolve));
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      void handlers.set(type, handler),
    clients: { get: async () => ({ postMessage: (message: unknown) => told.push(message) }) },
    skipWaiting: async () => {
      tookOver += 1;
    },
  };
  new Function("self", "caches", "fetch", SOURCE)(
    self,
    {
      open: async (name: string) => cacheOf(name),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
    fetchFake,
  );
  return {
    asked,
    files,
    told,
    /** The browser has the worker's script, while an older worker has the app's pages. */
    install: () => handlers.get("install")?.({ waitUntil: () => undefined }),
    tookOver: () => tookOver,
    served,
    /** How long the server's page is on its way from now on. */
    pageMs: (ms: number) => {
      pageMs = ms;
    },
    fileFor,
    /** Answers every file asked for since the last time. */
    answerFiles: (words = "file") => {
      for (const answer of files.values()) answer(new Response(words));
      files.clear();
    },
    here: () => [...store(FILES).keys()].map((url) => url.replace(ORIGIN, "")).sort(),
    keptBuild: async () =>
      /index-(\w+)\.js/.exec((await store(PAGES).get(PAGE)?.clone().text()) ?? "")?.[1],
    /** An open page's word to the worker; `heard` is what the worker says back to it. */
    say: (data: unknown, heard: unknown[] = []) =>
      handlers.get("message")?.({
        data,
        source: { postMessage: (message: unknown) => heard.push(message) },
        waitUntil: () => undefined,
      }),
    /** One of the app's files, as the worker answers for it. */
    file: (path: string): Promise<Response> => {
      let answer: Promise<Response> | undefined;
      handlers.get("fetch")?.({
        request: { method: "GET", mode: "cors", url: ORIGIN + path },
        respondWith: (part: Promise<Response>) => {
          answer = part;
        },
      });
      if (answer === undefined) throw new Error(`${path} was left to the browser`);
      return answer;
    },
    /** A load of the app: the page the worker answers with, and what it goes on with after. */
    load: async () => {
      const after: Promise<unknown>[] = [];
      let answer: Promise<Response> | undefined;
      handlers.get("fetch")?.({
        request: { method: "GET", mode: "navigate", url: PAGE },
        resultingClientId: "page",
        respondWith: (page: Promise<Response>) => {
          answer = page;
        },
        waitUntil: (work: Promise<unknown>) => void after.push(work),
      });
      const shown = answer?.then(async (page) => /index-(\w+)\.js/.exec(await page.text())?.[1]);
      return { shown, after };
    },
  };
}

const VENDOR = "/assets/vendor-v1.js";
const filesOf = (build: string) => [
  `/assets/index-${build}.js`,
  VENDOR,
  `/assets/index-${build}.css`,
];
/** What an update has to fetch: the vendor chunk is the same in both builds. */
const NEW = ["/assets/index-new.js", "/assets/index-new.css"];

describe("the app's page and files from the device", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  test("a load whose build is here whole waits for nothing from the network, page or file", async () => {
    // The server never answers: the line is dead, and nobody has noticed yet.
    const sw = worker({ kept: "old", served: "old", here: filesOf("old"), pageMs: 1e9 });
    const { shown } = await sw.load();
    const files = filesOf("old").map((path) => sw.file(path));
    await vi.advanceTimersByTimeAsync(0);
    expect(await shown).toBe("old");
    expect(await Promise.all(files.map(async (one) => (await one).text()))).toEqual(
      filesOf("old").map((path) => `${path} kept`),
    );
    expect(sw.asked).toEqual([PAGE]);
  });

  test("after an update the kept page shows, and gives way only once every file of the new build is here", async () => {
    const sw = worker({ kept: "old", served: "new", here: filesOf("old") });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(0);
    expect(await shown).toBe("old");
    await vi.advanceTimersByTimeAsync(20);
    // What both builds have is not fetched again.
    expect([...sw.files.keys()]).toEqual(NEW);
    sw.files.get("/assets/index-new.js")?.(new Response("js"));
    await vi.advanceTimersByTimeAsync(100);
    // One is still on its way: a load now gets the old page, which works, and nobody is told to reload.
    expect([await sw.keptBuild(), sw.told]).toEqual(["old", []]);
    sw.files.get("/assets/index-new.css")?.(new Response("css"));
    await vi.advanceTimersByTimeAsync(0);
    expect([await sw.keptBuild(), sw.told]).toEqual(["new", [{ type: "omp-app:page-changed" }]]);
    // The next load has all of it here.
    sw.asked.length = 0;
    const next = await sw.load();
    const files = filesOf("new").map((path) => sw.file(path));
    await vi.advanceTimersByTimeAsync(0);
    expect([await next.shown, (await Promise.all(files)).length, sw.asked]).toEqual([
      "new",
      3,
      [PAGE],
    ]);
  });

  test("on a far link the new build's files wait for the page's own first work", async () => {
    const sw = worker({ kept: "old", served: "new", here: filesOf("old"), pageMs: 900 });
    await sw.load();
    await vi.advanceTimersByTimeAsync(900 + 7_000);
    expect(sw.files.size).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect([...sw.files.keys()]).toEqual(NEW);
  });

  test("a file that does not come leaves the kept page in place, for the next load to try again", async () => {
    const sw = worker({ kept: "old", served: "new", here: filesOf("old") });
    const { after } = await sw.load();
    await vi.advanceTimersByTimeAsync(20);
    for (const [name, answer] of sw.files)
      answer(new Response("file", { status: name.endsWith(".css") ? 404 : 200 }));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(after);
    expect([await sw.keptBuild(), sw.told]).toEqual(["old", []]);
    expect(sw.here()).not.toContain("/assets/index-new.css");
  });

  test("a part of the app is fetched once, whole, and is here from then on", async () => {
    const sw = worker({ kept: "old", served: "old", here: filesOf("old") });
    const part = "/assets/SettingsPage-x1.js";
    const twice = [sw.file(part), sw.file(part)];
    await vi.advanceTimersByTimeAsync(0);
    // The browser kept it empty: it is asked of the server itself.
    sw.files.get(part)?.(new Response(""));
    await vi.advanceTimersByTimeAsync(300);
    sw.files.get(part)?.(
      new Response("settings", { headers: { "content-type": "text/javascript" } }),
    );
    await vi.advanceTimersByTimeAsync(0);
    const answers = await Promise.all(twice);
    expect(answers.map((one) => one.headers.get("content-type"))).toEqual([
      "text/javascript",
      "text/javascript",
    ]);
    expect(await Promise.all(answers.map((one) => one.text()))).toEqual(["settings", "settings"]);
    expect(sw.asked).toEqual([part, `${part} reload`]);
    expect(await (await sw.file(part)).text()).toBe("settings");
    expect(sw.asked).toHaveLength(2);
  });

  test("a file a restarting server answers with an error is asked for again, one it does not have is not", async () => {
    const sw = worker({ kept: "old", served: "old", here: filesOf("old") });
    const part = sw.file("/assets/SettingsPage-x1.js");
    const gone = sw.file("/assets/Gone-x1.js");
    await vi.advanceTimersByTimeAsync(0);
    sw.files.get("/assets/SettingsPage-x1.js")?.(new Response("Bad Gateway", { status: 502 }));
    sw.files.get("/assets/Gone-x1.js")?.(new Response("", { status: 404 }));
    await vi.advanceTimersByTimeAsync(300);
    sw.files.get("/assets/SettingsPage-x1.js")?.(new Response("settings"));
    await vi.advanceTimersByTimeAsync(0);
    expect([await (await part).text(), (await gone).status]).toEqual(["settings", 404]);
    expect(sw.asked.filter((path) => path.includes("Gone"))).toHaveLength(1);
  });

  test("a newer worker takes over only at a page's word: WebKit ends the one before it with the files it still owes", async () => {
    const sw = worker({ kept: "old", served: "old", here: filesOf("old") });
    sw.install();
    expect(sw.tookOver()).toBe(0);
    sw.say({ type: "omp-app:take-over" });
    expect(sw.tookOver()).toBe(1);
  });

  test("the same build changes nothing: no file is fetched and nobody is told", async () => {
    const sw = worker({ kept: "old", served: "old", here: filesOf("old") });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(100);
    expect(await shown).toBe("old");
    expect([sw.asked, sw.told]).toEqual([[PAGE], []]);
  });

  test("a kept page with files missing is not shown: the server has only its own build's", async () => {
    const sw = worker({ kept: "old", served: "new", here: filesOf("old").slice(1) });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(20);
    expect(await shown).toBe("new");
    expect(await sw.keptBuild()).toBe("new");
  });

  test("but it shows when the server's page does not come: a window that stands still says nothing", async () => {
    const sw = worker({ kept: "old", served: "old", here: [], pageMs: 1e9 });
    const { shown } = await sw.load();
    let build: string | undefined;
    void shown?.then((one) => {
      build = one;
    });
    await vi.advanceTimersByTimeAsync(4_900);
    expect(build).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(build).toBe("old");
  });

  test("an open page that asks for the server's build hears once its files are here, and the next load shows it", async () => {
    const sw = worker({ kept: "old", served: "new", here: filesOf("old") });
    const heard: unknown[] = [];
    sw.say({ type: "omp-app:bring-page", path: "/" }, heard);
    await vi.advanceTimersByTimeAsync(20);
    expect([[...sw.files.keys()], heard]).toEqual([NEW, []]);
    sw.answerFiles();
    await vi.advanceTimersByTimeAsync(0);
    expect([await sw.keptBuild(), heard]).toEqual(["new", [{ type: "omp-app:page-changed" }]]);
    // Another tab brought it meanwhile: nothing to fetch again, and this one hears at once.
    sw.say({ type: "omp-app:bring-page", path: "/" }, heard);
    await vi.advanceTimersByTimeAsync(20);
    expect([sw.files.size, heard.length]).toEqual([0, 2]);
    // No other page of the server is ever kept.
    sw.say({ type: "omp-app:bring-page", path: "/files/x" }, heard);
    await vi.advanceTimersByTimeAsync(20);
    expect(heard).toHaveLength(2);
  });

  test("a page long on its way does not take the place of one asked for later", async () => {
    const sw = worker({ kept: "old", served: "old", here: filesOf("old"), pageMs: 60_000 });
    // Asked for on a line that then stood still; the server was updated, and the page asked again.
    await sw.load();
    await vi.advanceTimersByTimeAsync(20_000);
    sw.served.build = "new";
    sw.pageMs(20);
    sw.say({ type: "omp-app:bring-page", path: "/" });
    await vi.advanceTimersByTimeAsync(20);
    sw.answerFiles();
    await vi.advanceTimersByTimeAsync(0);
    expect(await sw.keptBuild()).toBe("new");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await sw.keptBuild()).toBe("new");
  });

  test("a page asks a while after its load that its own build is here whole; whole, nothing is asked of the server", async () => {
    // The first load of all: the worker took over after it, and has nothing yet.
    const sw = worker({ served: "new" });
    const heard: unknown[] = [];
    sw.say({ type: "omp-app:keep-page", path: "/" }, heard);
    await vi.advanceTimersByTimeAsync(20);
    expect([...sw.files.keys()]).toEqual(filesOf("new"));
    sw.answerFiles();
    await vi.advanceTimersByTimeAsync(0);
    expect([await sw.keptBuild(), sw.here(), heard]).toEqual(["new", filesOf("new").sort(), []]);
    sw.asked.length = 0;
    sw.say({ type: "omp-app:keep-page", path: "/" }, heard);
    await vi.advanceTimersByTimeAsync(100);
    expect([sw.asked, heard]).toEqual([[], []]);
  });

  test("the files of a build two updates back go; those of the last one stay for a page still open on it", async () => {
    const sw = worker({
      kept: "old",
      served: "new",
      here: [...filesOf("old"), "/assets/Part-old.js"],
    });
    sw.fileFor("/assets/Part-older.js", "older");
    sw.fileFor("/assets/index-older.js", "older");
    sw.say({ type: "omp-app:bring-page", path: "/" });
    await vi.advanceTimersByTimeAsync(20);
    sw.answerFiles();
    await vi.advanceTimersByTimeAsync(0);
    expect(sw.here()).toEqual([...filesOf("old"), "/assets/Part-old.js", ...NEW].sort());
    sw.served.build = "newer";
    sw.say({ type: "omp-app:bring-page", path: "/" });
    await vi.advanceTimersByTimeAsync(20);
    sw.answerFiles();
    await vi.advanceTimersByTimeAsync(0);
    expect(sw.here()).toEqual([...filesOf("newer"), ...NEW].sort());
  });

  test("with none kept, the server's page shows and is kept, and so is each file the page asks for", async () => {
    const sw = worker({ served: "new" });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(20);
    expect(await shown).toBe("new");
    expect(await sw.keptBuild()).toBe("new");
    const files = filesOf("new").map((path) => sw.file(path));
    await vi.advanceTimersByTimeAsync(0);
    sw.answerFiles();
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(files);
    expect(sw.here()).toEqual(filesOf("new").sort());
  });
});
