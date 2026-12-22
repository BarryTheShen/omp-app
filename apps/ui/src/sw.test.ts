import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * The service worker's page (`public/sw.js`), run with fakes of what a browser gives a worker: a load is answered with
 * the kept page, and an update's files come before its page takes the kept one's place.
 */
const SOURCE = readFileSync(fileURLToPath(new URL("../public/sw.js", import.meta.url)), "utf8");
const ORIGIN = "https://app.example";
const PAGE = `${ORIGIN}/`;

const html = (build: string, vendor = "v1") =>
  `<script type="module" src="/assets/index-${build}.js"></script><link href="/assets/vendor-${vendor}.js"><link href="/assets/index-${build}.css">`;
const pageOf = (build: string) =>
  new Response(html(build), { headers: { "content-type": "text/html;charset=utf-8" } });

/** A worker with `kept` as its page, a server whose page is `served`, and the browser's own cache of files. */
function worker(options: { kept?: string; served: string; pageMs?: number; inBrowser?: string[] }) {
  const pages = new Map<string, Response>();
  if (options.kept !== undefined) pages.set(PAGE, pageOf(options.kept));
  const inBrowser = new Set(options.inBrowser ?? []);
  const asked: string[] = [];
  /** Each file asked of the server, until the test answers it. */
  const files = new Map<string, (answer: Response) => void>();
  const told: unknown[] = [];
  const handlers = new Map<string, (event: unknown) => void>();
  const cache = {
    match: async (key: string) => pages.get(key)?.clone(),
    put: async (key: string, answer: Response) => void pages.set(key, answer),
  };
  class FakeRequest {
    readonly url: string;
    readonly cache: string | undefined;
    constructor(url: string, init?: { cache?: string }) {
      this.url = url;
      this.cache = init?.cache;
    }
  }
  const fetchFake = async (
    what: string | { url: string; cache?: string },
    how: { cache?: string } = {},
  ): Promise<Response> => {
    const url = (typeof what === "string" ? what : what.url).replace(`${ORIGIN}/assets`, "/assets");
    if (typeof what !== "string" && what.cache === "only-if-cached") {
      if (!inBrowser.has(url)) throw new TypeError("not in the cache");
      return new Response("");
    }
    asked.push(how.cache === "reload" ? `${url} reload` : url);
    if (url === PAGE) {
      await new Promise((resolve) => setTimeout(resolve, options.pageMs ?? 20));
      return pageOf(options.served);
    }
    return new Promise((resolve) => files.set(url, resolve));
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      void handlers.set(type, handler),
    clients: { get: async () => ({ postMessage: (message: unknown) => told.push(message) }) },
  };
  new Function("self", "caches", "fetch", "Request", SOURCE)(
    self,
    { open: async () => cache },
    fetchFake,
    FakeRequest,
  );
  return {
    asked,
    files,
    told,
    keptBuild: async () =>
      /index-(\w+)\.js/.exec((await pages.get(PAGE)?.clone().text()) ?? "")?.[1],
    /** An open page's word to the worker; `heard` is what the worker says back to it. */
    say: (data: unknown, heard: unknown[]) =>
      handlers.get("message")?.({
        data,
        source: { postMessage: (message: unknown) => heard.push(message) },
        waitUntil: () => undefined,
      }),
    /** A part of the app its page loads later, as the worker answers for it. */
    part: (path: string): Promise<Response> | undefined => {
      let answer: Promise<Response> | undefined;
      handlers.get("fetch")?.({
        request: { method: "GET", mode: "cors", url: ORIGIN + path },
        respondWith: (part: Promise<Response>) => {
          answer = part;
        },
      });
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

const OLD = ["/assets/index-old.js", "/assets/vendor-v1.js", "/assets/index-old.css"];
const NEW = ["/assets/index-new.js", "/assets/vendor-v1.js", "/assets/index-new.css"];

describe("the app's page from the device", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  test("after an update the kept page shows, and gives way only once every file of the new build is here", async () => {
    const sw = worker({ kept: "old", served: "new", inBrowser: OLD });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(0);
    expect(await shown).toBe("old");
    await vi.advanceTimersByTimeAsync(20);
    expect([...sw.files.keys()]).toEqual(NEW);
    sw.files.get("/assets/index-new.js")?.(new Response("js"));
    sw.files.get("/assets/index-new.css")?.(new Response("css"));
    await vi.advanceTimersByTimeAsync(100);
    // One is still on its way: a load now gets the old page, which works, and nobody is told to reload.
    expect([await sw.keptBuild(), sw.told]).toEqual(["old", []]);
    sw.files.get("/assets/vendor-v1.js")?.(new Response("js"));
    await vi.advanceTimersByTimeAsync(0);
    expect([await sw.keptBuild(), sw.told]).toEqual(["new", [{ type: "omp-app:page-changed" }]]);
  });

  test("on a far link the new build's files wait for the page's own first work", async () => {
    const sw = worker({ kept: "old", served: "new", inBrowser: OLD, pageMs: 900 });
    await sw.load();
    await vi.advanceTimersByTimeAsync(900 + 7_000);
    expect(sw.files.size).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect([...sw.files.keys()]).toEqual(NEW);
  });

  test("a file that does not come leaves the kept page in place, for the next load to try again", async () => {
    const sw = worker({ kept: "old", served: "new", inBrowser: OLD });
    const { after } = await sw.load();
    await vi.advanceTimersByTimeAsync(20);
    for (const [name, answer] of sw.files)
      answer(new Response("file", { status: name.endsWith(".css") ? 404 : 200 }));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(after);
    expect([await sw.keptBuild(), sw.told]).toEqual(["old", []]);
  });

  test("a file the browser kept empty is fetched anew before the new page takes the old one's place", async () => {
    const sw = worker({ kept: "old", served: "new", inBrowser: OLD });
    await sw.load();
    await vi.advanceTimersByTimeAsync(20);
    for (const [name, answer] of sw.files)
      answer(new Response(name.endsWith("vendor-v1.js") ? "" : "file"));
    sw.files.clear();
    await vi.advanceTimersByTimeAsync(0);
    expect(await sw.keptBuild()).toBe("old");
    expect([...sw.files.keys()]).toEqual(["/assets/vendor-v1.js"]);
    sw.files.get("/assets/vendor-v1.js")?.(new Response("file"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await sw.keptBuild()).toBe("new");
  });

  test("a part the browser kept empty is fetched anew, and given to the page whole", async () => {
    const sw = worker({ kept: "old", served: "old", inBrowser: OLD });
    const part = sw.part("/assets/SettingsPage-x1.js");
    await vi.advanceTimersByTimeAsync(0);
    sw.files.get("/assets/SettingsPage-x1.js")?.(new Response(""));
    await vi.advanceTimersByTimeAsync(300);
    sw.files.get("/assets/SettingsPage-x1.js")?.(new Response("settings"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await (await part)?.text()).toBe("settings");
    expect(sw.asked).toEqual(["/assets/SettingsPage-x1.js", "/assets/SettingsPage-x1.js reload"]);
  });

  test("the same build changes nothing: no file is fetched and nobody is told", async () => {
    const sw = worker({ kept: "old", served: "old", inBrowser: OLD });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(100);
    expect(await shown).toBe("old");
    expect([sw.asked, sw.told]).toEqual([[PAGE], []]);
  });

  test("a kept page whose files the browser let go is not shown: the server has only its own build's", async () => {
    const sw = worker({ kept: "old", served: "new", inBrowser: OLD.slice(1) });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(20);
    expect(await shown).toBe("new");
    expect(await sw.keptBuild()).toBe("new");
  });

  test("an open page that asks for the server's build hears once its files are here, and the next load shows it", async () => {
    const sw = worker({ kept: "old", served: "new", inBrowser: OLD });
    const heard: unknown[] = [];
    sw.say({ type: "omp-app:bring-page", path: "/" }, heard);
    await vi.advanceTimersByTimeAsync(20);
    expect([[...sw.files.keys()], heard]).toEqual([NEW, []]);
    for (const answer of sw.files.values()) answer(new Response("file"));
    await vi.advanceTimersByTimeAsync(0);
    expect([await sw.keptBuild(), heard]).toEqual(["new", [{ type: "omp-app:page-changed" }]]);
    // Another tab brought it meanwhile: nothing to fetch again, and this one hears at once.
    sw.files.clear();
    sw.say({ type: "omp-app:bring-page", path: "/" }, heard);
    await vi.advanceTimersByTimeAsync(20);
    expect([sw.files.size, heard.length]).toEqual([0, 2]);
    // No other page of the server is ever kept.
    sw.say({ type: "omp-app:bring-page", path: "/files/x" }, heard);
    await vi.advanceTimersByTimeAsync(20);
    expect(heard).toHaveLength(2);
  });

  test("with none kept, the server's page shows and is kept", async () => {
    const sw = worker({ served: "new" });
    const { shown } = await sw.load();
    await vi.advanceTimersByTimeAsync(20);
    expect(await shown).toBe("new");
    expect(await sw.keptBuild()).toBe("new");
  });
});
