import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CdpEvent } from "./cdp";
import {
  browserDownloads,
  chromeUserAgent,
  devToolsAddress,
  fontsWith,
  ServerBrowser,
  streamPage,
} from "./server-browser";

const soon = (ms = 20) => new Promise((done) => setTimeout(done, ms));

describe("streamPage: a page's pictures", () => {
  /** Chrome, as far as a stream of pictures goes: `shot` is what the page looks like now. */
  function chrome() {
    const listeners = new Set<(event: CdpEvent) => void>();
    const page = { shot: "first", shots: 0, fails: 0, hangs: 0 };
    return {
      page,
      cdp: {
        closed: false,
        on: (listener: (event: CdpEvent) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        send: async <T>(method: string): Promise<T> => {
          if (method !== "Page.captureScreenshot") return {} as T;
          page.shots += 1;
          if (page.shots <= page.fails) throw new Error("Unable to capture screenshot");
          if (page.shots <= page.hangs) return new Promise<T>(() => undefined);
          return { data: page.shot } as T;
        },
      },
      streams: (data: string) => {
        const metadata = { deviceWidth: 400, deviceHeight: 600 };
        for (const listener of listeners)
          listener({
            method: "Page.screencastFrame",
            sessionId: "s",
            params: { data, sessionId: 1, metadata },
          });
      },
    };
  }
  const SIZE = { width: 400, height: 600 };

  test("one the stream says nothing of is looked at until it does", async () => {
    const { cdp, page, streams } = chrome();
    const seen: string[] = [];
    let late = 0;
    const stop = await streamPage(
      cdp,
      "s",
      SIZE,
      ({ data }) => seen.push(data),
      () => {
        late += 1;
      },
      5,
    );
    await soon(60);
    page.shot = "typed in";
    await soon(60);
    // The same picture is sent once.
    expect(seen).toEqual(["first", "typed in"]);
    streams("streamed");
    const { shots } = page;
    await soon(60);
    expect(seen).toEqual(["first", "typed in", "streamed"]);
    expect(page.shots).toBeLessThanOrEqual(shots + 1);
    expect(late).toBe(1);
    await stop();
  });

  test("a picture that fails, or never comes, is asked for again, and what failed is told once", async () => {
    for (const trouble of [{ fails: 2 }, { hangs: 2 }]) {
      const { cdp, page } = chrome();
      Object.assign(page, trouble);
      const seen: string[] = [];
      const told: string[] = [];
      const stop = await streamPage(
        cdp,
        "s",
        SIZE,
        ({ data }) => seen.push(data),
        (what) => told.push(what),
        5,
      );
      await soon(150);
      await stop();
      expect(seen).toEqual(["first"]);
      expect(told).toEqual([
        "no frame from the stream",
        "fails" in trouble ? "Error: Unable to capture screenshot" : "a picture that did not come",
      ]);
      const { shots } = page;
      await soon(60);
      expect(page.shots).toBe(shots);
    }
  });

  test("one that is streamed at once has no picture taken, and none after its end", async () => {
    const { cdp, page, streams } = chrome();
    const seen: string[] = [];
    const stop = await streamPage(cdp, "s", SIZE, ({ data }) => seen.push(data), undefined, 5);
    streams("streamed");
    await soon(40);
    expect(page.shots).toBe(0);
    await stop();
    const unseen = await streamPage(cdp, "s", SIZE, ({ data }) => seen.push(data), undefined, 5);
    await unseen();
    await soon(40);
    expect(page.shots).toBe(0);
    expect(seen).toEqual(["streamed"]);
  });
});

describe("devToolsAddress: where Chrome's DevTools listen, from its output", () => {
  test("a fixed port, for which Chrome writes no DevToolsActivePort file, among its other lines", () => {
    const output = [
      "",
      "DevTools listening on ws://127.0.0.1:9333/devtools/browser/340aecf5-905f-466a-ad67-f826d18ea967",
      "[180653:180653:1103/124530.523379:ERROR:dbus/object_proxy.cc:572] Failed to call method",
      "Created TensorFlow Lite XNNPACK delegate for CPU.",
    ].join("\n");
    expect(devToolsAddress(output)).toEqual({
      host: "127.0.0.1:9333",
      path: "/devtools/browser/340aecf5-905f-466a-ad67-f826d18ea967",
    });
  });

  test("on ::1, where another program has the port on 127.0.0.1", () => {
    expect(devToolsAddress("DevTools listening on ws://[::1]:9333/devtools/browser/a")).toEqual({
      host: "[::1]:9333",
      path: "/devtools/browser/a",
    });
  });

  test("nothing said yet, or the line cut before its address ends: none", () => {
    expect(devToolsAddress("[1:1:ERROR:dbus] Failed to call method")).toBeNull();
    expect(devToolsAddress("DevTools listening on ws://127.0.0.1:9333")).toBeNull();
  });
});

describe("browserDownloads: where the app's browser saves", () => {
  test("a folder of its own in Downloads, by the name the desktop gives those", async () => {
    const home = await mkdtemp(join(import.meta.dir, "../../../../.data/downloads-"));
    try {
      expect(browserDownloads(home, {})).toBe(join(home, "Downloads", "omp-app browser"));
      await Bun.write(
        join(home, ".config/user-dirs.dirs"),
        '# made by xdg-user-dirs\nXDG_DESKTOP_DIR="$HOME/Bureau"\nXDG_DOWNLOAD_DIR="$HOME/Téléchargements"\n',
      );
      expect(browserDownloads(home, {})).toBe(join(home, "Téléchargements", "omp-app browser"));
    } finally {
      await rm(home, { recursive: true });
    }
  });
});

describe("chromeUserAgent: what the app's browser tells websites it is", () => {
  test("plain Chrome of the browser's own major version, never HeadlessChrome", () => {
    expect(chromeUserAgent("Google Chrome 156.0.8078.73 \n")).toBe(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
    );
    expect(chromeUserAgent("Chromium 141.0.7390.54 built on Debian 13")).toContain(
      " Chrome/141.0.0.0 ",
    );
  });

  test("none when the version cannot be read, so the browser says what it says itself", () => {
    expect(chromeUserAgent("")).toBeNull();
    expect(chromeUserAgent("not a browser")).toBeNull();
  });
});

test("fontsWith: a folder of fonts beside the system's, or beside those a person set up", () => {
  expect(fontsWith("/srv/fonts & more")).toContain("<dir>/srv/fonts &amp; more</dir>");
  expect(fontsWith("/srv/fonts")).toContain(">/etc/fonts/fonts.conf</include>");
  expect(fontsWith("/srv/fonts", "/home/me/fonts.conf")).toContain(
    ">/home/me/fonts.conf</include>",
  );
});

/** The stand-in is a script: Windows starts none as a program. */
const scripted = test.skipIf(process.platform === "win32");

describe("ServerBrowser: how it is started, over a stand-in for Chrome", () => {
  const chrome = join(import.meta.dir, "../../test/fixtures/fake-chrome.ts");
  let home: string;
  /** Another program's, as a browser of its own: what was asked of it. */
  let others: string[];
  let other: ReturnType<typeof Bun.serve>;
  const browsers: ServerBrowser[] = [];
  beforeEach(async () => {
    home = await mkdtemp(join(import.meta.dir, "../../../../.data/browser-"));
    others = [];
    other = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: ({ url }) => {
        others.push(url);
        return new Response(null, { status: 404 });
      },
    });
  });
  afterEach(async () => {
    for (const browser of browsers.splice(0)) await browser.stop();
    await other.stop(true);
    await rm(home, { recursive: true });
  });
  const browserOn = (port: number | undefined): ServerBrowser => {
    const browser = new ServerBrowser({
      chrome,
      profileDir: join(home, "profile"),
      downloadsDir: join(home, "downloads"),
      port: port ?? 0,
    });
    browsers.push(browser);
    return browser;
  };
  scripted(
    "where another program has its port it takes another, keeps to that, and leaves the program alone",
    async () => {
      const { port } = other;
      const taken = `http://127.0.0.1:${port}`;
      const first = browserOn(port);
      expect(first.address()).toBe(taken);
      await first.start();
      const address = first.address();
      // The one no agent may have on its page.
      expect(`http://127.0.0.1:${first.port}`).toBe(address ?? "");
      expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(address).not.toBe(taken);
      expect(first.tabs()).toHaveLength(1);
      await first.stop();

      // The server started again: omp's settings still name that address.
      const second = browserOn(port);
      expect(second.address()).toBe(address);
      await second.start();
      expect(second.address()).toBe(address);
      expect(others).toEqual([]);
      await second.stop();

      // Its own port is free again.
      await other.stop(true);
      const third = browserOn(port);
      await third.start();
      expect(third.address()).toBe(taken);
    },
  );

  scripted(
    "a start that failed leaves no Chrome that would keep the next one from starting",
    async () => {
      const browser = browserOn(0);
      process.env.FAKE_CHROME_REFUSES = "1";
      try {
        await expect(browser.start()).rejects.toThrow(
          "The browser refused its DevTools connection.",
        );
      } finally {
        delete process.env.FAKE_CHROME_REFUSES;
      }
      expect(browser.running).toBe(false);
      await browser.start();
      expect(browser.running).toBe(true);
    },
  );

  scripted(
    "a Chrome left with its profile by a server that was killed is ended; one with another profile stays",
    async () => {
      const left = (profile: string) => {
        const child = Bun.spawn(
          [
            chrome,
            "--remote-debugging-port=0",
            `--user-data-dir=${join(home, profile)}`,
            "about:blank",
          ],
          { stdout: "ignore", stderr: "pipe" },
        );
        return { child, listens: child.stderr.getReader().read() };
      };
      await mkdir(join(home, "profile"));
      await mkdir(join(home, "profile-2"));
      const [ours, theirs] = [left("profile"), left("profile-2")];
      await Promise.all([ours.listens, theirs.listens]);
      try {
        const browser = browserOn(0);
        await browser.start();
        expect(browser.running).toBe(true);
        expect(await ours.child.exited).toBe(0);
        expect(theirs.child.exitCode).toBeNull();
      } finally {
        theirs.child.kill();
        await theirs.child.exited;
      }
    },
  );

  test("a program that cannot run says why, and nothing is waited for", async () => {
    const browser = new ServerBrowser({
      chrome: join(home, "no-chrome"),
      profileDir: join(home, "profile"),
      downloadsDir: join(home, "downloads"),
      port: 0,
    });
    await expect(browser.start()).rejects.toThrow(
      /Could not start the app's browser\. .*no-chrome/,
    );
  });
});
