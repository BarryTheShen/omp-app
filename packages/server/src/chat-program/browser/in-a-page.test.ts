/**
 * The browser's tools in a real Chrome, on pages of this test's own. The browser is the app's, which has the pages behind
 * one another as the person's has them: none of the chat's is ever in front.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { CdpConnection } from "../../browser/cdp";
import { HOLD_MS } from "../../browser/chat-line";
import { findChrome, ServerBrowser } from "../../browser/server-browser";
import { Browser } from "./browser";
import { CALL_MS } from "./tab";
import { browserTools } from "./tools";

const chrome = findChrome(process.env);

const PAGES: Record<string, string> = {
  "/form": `<title>Order</title><h1>Order</h1>
    <label>Name <input id=name value="old" onkeydown="this.dataset.keys = +(this.dataset.keys ?? 0) + 1"></label>
    <label>Note <textarea id=note></textarea></label>
    <label>Day <input id=day type=date></label>
    <label>Size <select id=size multiple><option value=s>Small</option><option value=m>Middle one</option><option>Large</option></select></label>
    <input id=gift type=checkbox style="position:absolute;opacity:0;width:1px;height:1px"><label for=gift>As a gift</label>
    <input id=away type=checkbox style="display:none"><label for=away>Leave at the door</label>
    <div id=rich contenteditable style="min-height:20px">some words</div>
    <input id=files type=file multiple>
    <button onclick="done()">Send</button><output></output>
    <script>function done() {
      const at = (id) => document.getElementById(id);
      document.querySelector("output").textContent = JSON.stringify({
        name: at("name").value, keys: at("name").dataset.keys, note: at("note").value, day: at("day").value,
        size: [...at("size").selectedOptions].map((one) => one.value), gift: at("gift").checked, away: at("away").checked,
        rich: at("rich").innerText, files: [...at("files").files].map((one) => one.name + " " + one.size + " " + one.type),
      });
    }</script>`,
  "/long": `<title>Long</title><style>body{margin:0}header{position:fixed;inset:0 0 auto;height:200px;background:#eee}</style>
    <header>A bar that stays</header><div style="height:3000px"></div>
    <button onclick="document.title='pressed'">Far down</button><div style="height:120px"></div>
    <div style="position:relative"><button>Beneath</button><div style="position:absolute;inset:0;background:#fff">A cover</div></div>`,
  "/asks": `<title>Asks</title><button onclick="document.title = confirm('Throw it away?') ? 'thrown' : 'kept'">Throw</button>
    <button onclick="document.title = 'called ' + prompt('What is it called?')">Name</button>
    <button onclick="alert('Saved it'); document.title = 'saved'">Save</button>`,
  "/leads": `<title>Leads</title><a href="/late">To the late one</a> <a href="/form" target=_blank>In a tab of its own</a>
    <button onclick="setTimeout(() => document.body.append('Here it is'), 900)">Fetch</button>
    <button onclick="setTimeout(() => this.remove(), 700)">Fades</button>`,
  "/late": "<title>Late</title><h1>It came late</h1>",
  "/files": `<title>Files</title><button onclick="this.nextElementSibling.click()">Attach</button><input type=file hidden
    onchange="document.title = 'got ' + this.files[0].name"> <a href="/report.txt" download>The report</a>
    <select aria-label="Kind" onchange="document.title = this.value"><option>One</option><option>Two</option></select>`,
  "/corner": `<title>Corner</title><style>body{margin:0}button{position:fixed;padding:0;border:0;width:9px;height:9px;
    right:3px;bottom:3px}</style><button aria-label="Tiny" onclick="document.title='pressed'"></button>`,
  "/inner": `<body style="margin:30px"><button onclick="this.textContent = 'Paid'">Pay</button>
    <input aria-label="Card"><p>Within</p><button onclick="this.nextElementSibling.click()">Scan</button>
    <input type=file hidden onchange="this.previousElementSibling.textContent = this.files[0].name">`,
};

async function until(check: () => boolean): Promise<void> {
  for (const end = Date.now() + 5_000; !check(); await Bun.sleep(20))
    if (Date.now() > end) throw new Error(`timed out: ${check}`);
}

test("a call waits longer than the door to the person's browser holds it, so its reason is heard", () => {
  expect(CALL_MS).toBeGreaterThan(HOLD_MS + 1_000);
});

test("a tab that the browser lists before it has said that it is open is not taken for the user's", async () => {
  const targets = [{ targetId: "theirs", type: "page", title: "Theirs", url: "about:blank" }];
  // As the person's own does, by the relay of its extension.
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, server) =>
      server.upgrade(request)
        ? undefined
        : Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}` }),
    websocket: {
      message: async (socket, text) => {
        const { id, method } = JSON.parse(String(text));
        if (method === "Target.createTarget") {
          targets.push({ targetId: "new", type: "page", title: "New", url: "about:blank" });
          await Bun.sleep(100);
        }
        const result =
          method === "Target.getTargets" ? { targetInfos: targets } : { targetId: "new" };
        socket.send(JSON.stringify({ id, result }));
      },
    },
  });
  const chat = new Browser(async () => ({
    address: `http://127.0.0.1:${relay.port}`,
    whose: "person",
  }));
  const helper = chat.beside();
  const opens = helper.open().catch(() => undefined);
  await until(() => targets.length === 2);
  const { others } = await chat.list();
  expect(others.map(({ title }) => title)).toEqual(["Theirs"]);
  await Promise.all([chat.end(), helper.end(), opens]);
  await relay.stop(true);
});

test("tabs opened at once have one line to the browser, which goes with them", async () => {
  let made = 0;
  let there = 0;
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, server) =>
      server.upgrade(request)
        ? undefined
        : Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}` }),
    websocket: {
      open: () => {
        made += 1;
        there += 1;
      },
      close: () => {
        there -= 1;
      },
      message: (socket, text) => {
        const { id } = JSON.parse(String(text));
        socket.send(JSON.stringify({ id, result: { targetId: `new ${id}` } }));
      },
    },
  });
  const address = `http://127.0.0.1:${relay.port}`;
  const chat = new Browser(async () => ({ address, whose: "person" }));
  await Promise.allSettled([chat.open(), chat.open()]);
  expect([made, there]).toEqual([1, 1]);
  await chat.end();
  await until(() => there === 0);
  await relay.stop(true);
});

test("a chat ends though its browser answers nothing more", async () => {
  let gone = false;
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, server) =>
      server.upgrade(request)
        ? undefined
        : Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}` }),
    websocket: {
      message: (socket, text) => {
        const { id, method } = JSON.parse(String(text));
        // The tab is there, and that is the last that is heard of the browser.
        if (!gone) socket.send(JSON.stringify({ id, result: { targetId: "new" } }));
        gone ||= method === "Target.createTarget";
      },
    },
  });
  const address = `http://127.0.0.1:${relay.port}`;
  const chat = new Browser(async () => ({ address, whose: "person" }));
  const opens = chat.open().catch(() => undefined);
  await until(() => gone);
  await chat.end();
  await opens;
  await relay.stop(true);
});

describe.skipIf(chrome === null)("the browser's tools in a page", () => {
  let folder: string;
  let site: ReturnType<typeof Bun.serve>;
  let app: ServerBrowser;
  let browser: Browser;
  let asked = 0;

  /** What a tool answers, or why it failed, in words. */
  const call = async (
    name: string,
    params: object,
    signal?: AbortSignal,
    of = browser,
  ): Promise<string> => {
    const tool = browserTools(of).find((one) => one.name === name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    try {
      const { content } = await tool.run(params, { agent: "main", signal });
      return content
        .map((part) => (part.type === "text" ? part.text : `[${part.type}]`))
        .join("\n");
    } catch (error) {
      return `FAILED ${error instanceof Error ? error.message : error}`;
    }
  };
  const open = (path: string): Promise<string> =>
    call("browser_open", { url: `${site.url.origin}${path}` });
  const steps = (...given: object[]): Promise<string> => call("browser_do", { steps: given });
  const title = async (): Promise<string> =>
    call("browser_script", { code: "return document.title" });

  beforeAll(async () => {
    if (chrome === null) return;
    folder = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "browser-tools-"));
    site = Bun.serve({
      port: 0,
      hostname: "0.0.0.0",
      fetch: async (request) => {
        const { pathname, port } = new URL(request.url);
        if (pathname === "/late") await Bun.sleep(900);
        // The other name of this computer is another site: Chrome gives what is framed from there a process of its own.
        const page =
          pathname === "/framed"
            ? `<title>Framed</title><div style="height:900px"></div><iframe title="Near" src="/inner" width=300 height=150></iframe>
               <iframe title="Far" src="http://localhost:${port}/inner" width=300 height=150></iframe>`
            : PAGES[pathname];
        if (pathname === "/report.txt")
          return new Response("all of it", {
            headers: { "content-disposition": "attachment; filename=report.txt" },
          });
        if (page === undefined) return new Response("none", { status: 404 });
        return new Response(`<!doctype html><meta charset=utf-8>${page}`, {
          headers: { "content-type": "text/html" },
        });
      },
    });
    app = new ServerBrowser({
      chrome,
      profileDir: join(folder, "profile"),
      downloadsDir: join(folder, "downloads"),
      port: 0,
      // The pages are this test's own, and a container has no sandbox to give.
      noSandbox: true,
    });
    await app.start();
    browser = new Browser(async () => {
      asked += 1;
      return { address: app.address() ?? "", whose: "app", downloads: app.downloads };
    });
  }, 60_000);

  afterAll(async () => {
    if (chrome === null) return;
    await browser.end();
    await app.stop();
    await site.stop(true);
    await rm(folder, { recursive: true, force: true });
  });

  /** The mark of the thing whose line has these words. */
  const markOf = (page: string, words: string): string => {
    const line = page.split("\n").find((one) => one.includes(words));
    const [, mark] = /\[((?:f\d+)?e\d+)\]/.exec(line ?? "") ?? [];
    if (mark === undefined) throw new Error(`no mark for ${words} in\n${page}`);
    return mark;
  };

  test("a form is filled in as a person would, and sent", async () => {
    const page = await open("/form");
    expect(page).toStartWith(
      `Tab t1 in the app's browser: "Order" ${site.url.origin}/form\n- heading "Order" (level 1)`,
    );
    expect(page).toContain('- textbox "Name"');
    const file = join(folder, "list.txt");
    await Bun.write(file, "three");
    const answer = await steps(
      { do: "type", on: markOf(page, '"Name"'), text: "Ünal 😀" },
      { do: "type", on: markOf(page, '"Note"'), text: "one\ntwo" },
      { do: "type", on: "#day", text: "2027-03-04" },
      { do: "pick", on: "#size", text: "Middle one\nLarge" },
      { do: "check", on: markOf(page, '"As a gift"') },
      { do: "check", on: "#away" },
      { do: "check", on: "#away" },
      { do: "type", on: "#rich", text: "other words" },
      { do: "upload", on: "#files", files: [file] },
      { do: "click", on: "text=send" },
    );
    const said = /\{"name.*\}/.exec(answer)?.[0] ?? answer;
    expect(JSON.parse(said)).toEqual({
      name: "Ünal 😀",
      // One for each letter: a page may listen to them.
      keys: "6",
      note: "one\ntwo",
      day: "2027-03-04",
      size: ["m", "Large"],
      gift: true,
      away: true,
      rich: "other words",
      files: ["list.txt 5 text/plain"],
    });
  }, 30_000);

  test("what is far down is brought into view, from under a bar that stays; what has something over it is not pressed", async () => {
    await open("/long");
    await steps({ do: "click", on: "text=Far down" });
    expect(await title()).toBe("pressed");
    expect(await steps({ do: "click", on: "text=Beneath" })).toStartWith(
      'FAILED Step 1 of 1 was not done: text=Beneath lies under <div> "A cover".',
    );
  }, 30_000);

  test("what a page asks in a box is told, and answered by a step", async () => {
    await open("/asks");
    const asks = await steps({ do: "click", on: "text=Throw" });
    expect(asks).toContain(
      'The page asks in a box, and does nothing until it is answered: "Throw it away?"',
    );
    // Nothing else is done meanwhile, and it is said why.
    expect(await steps({ do: "click", on: "text=Save" })).toStartWith(
      "FAILED Step 1 of 1 was not done: the page asks something first.",
    );
    expect(await call("browser_look", {})).toContain('"Throw it away?"');
    await steps({ do: "cancel" });
    expect(await title()).toBe("kept");
    await steps({ do: "click", on: "text=Name" }, { do: "ok", text: "Tom" });
    expect(await title()).toBe("called Tom");
    // What it only says needs no answer.
    expect(await steps({ do: "click", on: "text=Save" })).toContain(
      'The page said in a box: "Saved it"',
    );
    expect(await title()).toBe("saved");
  }, 30_000);

  test("the page a link leads to is waited for, and what comes by itself when it is asked for", async () => {
    await open("/leads");
    const fetched = await steps(
      { do: "click", on: "text=Fetch" },
      { do: "wait_for", on: "text=Here it is" },
    );
    expect(fetched).toStartWith("Tab ");
    expect(fetched).toContain("Here it is");
    const faded = await steps(
      { do: "click", on: "text=Fades" },
      { do: "wait_gone", on: "text=Fades" },
    );
    expect(faded).toStartWith("Tab ");
    expect(faded).not.toContain("Fades");
    expect(await steps({ do: "wait_for", on: "text=Never", seconds: 0.4 })).toStartWith(
      "FAILED Step 1 of 1 was not done: text=Never did not come within 0 s.",
    );
    expect(await steps({ do: "click", on: "text=To the late one" })).toContain(
      '- heading "It came late"',
    );
    expect(await steps({ do: "back" })).toContain('"Leads"');
  }, 30_000);

  test("a tab that a page opens is the chat's too, and is closed with the rest", async () => {
    await open("/leads");
    const answer = await steps({ do: "click", on: "text=In a tab of its own" });
    const [, name] = /A tab was opened meanwhile, perhaps by this page: (t\d+)/.exec(answer) ?? [];
    expect(name).toBeString();
    expect(await call("browser_look", { tab: name })).toContain('- heading "Order"');
    await call("browser_tabs", { close: [name] });
    expect(await call("browser_look", { tab: name })).toBe(`FAILED You have no tab ${name}.`);
  }, 30_000);

  test("what is framed is seen and worked in, of the same site and of another", async () => {
    await open("/framed");
    // The frame of another site is told of a moment after the page.
    const page = await steps({ do: "wait", seconds: 0.3 });
    expect(page).toContain('- frame "Near"');
    expect(page).toContain('- frame "Far"');
    const pays = page.split("\n").filter((line) => line.includes('button "Pay"'));
    const cards = page.split("\n").filter((line) => line.includes('textbox "Card"'));
    expect([pays.length, cards.length]).toEqual([2, 2]);
    expect(pays.some((line) => /\[f\d+e\d+\]/.test(line))).toBeTrue();
    const after = await steps(
      ...pays.map((line) => ({ do: "click", on: markOf(line, "Pay") })),
      ...cards.map((line, nth) => ({ do: "type", on: markOf(line, "Card"), text: `42 ${nth}` })),
    );
    expect(after.match(/button "Paid"/g)).toHaveLength(2);
    expect(after).toContain(": 42 0");
    expect(after).toContain(": 42 1");
    const file = join(folder, "card.txt");
    await Bun.write(file, "42");
    for (const line of page.split("\n").filter((each) => each.includes('button "Scan"'))) {
      const [, wanted] =
        /a step "upload" on (\S+) gives/.exec(
          await steps({ do: "click", on: markOf(line, "Scan") }),
        ) ?? [];
      expect(await steps({ do: "upload", on: wanted, files: [file] })).toContain(
        'button "card.txt"',
      );
    }
  }, 30_000);

  test("files: a page that asks for some is given them, and it is said where one goes that it saves", async () => {
    const file = join(folder, "list.txt");
    await Bun.write(file, "three");
    await open("/files");
    const [, wanted] =
      /The page wants files: a step "upload" on (e\d+) gives them\./.exec(
        await steps({ do: "click", on: "text=Attach" }),
      ) ?? [];
    await steps({ do: "upload", on: wanted, files: [file] });
    expect(await title()).toBe("got list.txt");
    const saves = `The browser saves "report.txt" in ${join(folder, "downloads")}.`;
    expect(await steps({ do: "click", on: "text=The report" })).toContain(saves);
    expect(await open("/report.txt")).toContain(saves);
    const saved = Bun.file(join(folder, "downloads", "report.txt"));
    for (let tries = 0; !(await saved.exists()) && tries < 50; tries++) await Bun.sleep(100);
    expect(await saved.text()).toBe("all of it");
  }, 30_000);

  test("an option of a list is chosen by a click on it", async () => {
    const page = await open("/files");
    await steps({ do: "click", on: markOf(page, 'option "Two"') });
    expect(await title()).toBe("Two");
  }, 30_000);

  test("in a browser that shows every page larger, what is small is still hit", async () => {
    const profileDir = join(folder, "larger");
    // 125 %: Chrome counts in steps of 1.2.
    const level = Math.log(1.25) / Math.log(1.2);
    await Bun.write(
      join(profileDir, "Default", "Preferences"),
      JSON.stringify({ partition: { default_zoom_level: { x: level } } }),
    );
    const larger = new ServerBrowser({
      chrome: chrome ?? "",
      profileDir,
      downloadsDir: join(folder, "downloads"),
      port: 0,
      noSandbox: true,
    });
    await larger.start();
    const before = browser;
    browser = new Browser(async () => ({ address: larger.address() ?? "", whose: "app" }));
    try {
      const page = await open("/corner");
      expect(await call("browser_script", { code: "return devicePixelRatio" })).toBe("1.25");
      await steps({ do: "click", on: markOf(page, '"Tiny"') });
      expect(await title()).toBe("pressed");
    } finally {
      await browser.end();
      await larger.stop();
      browser = before;
    }
  }, 60_000);

  test("it is looked at as words, as a picture, by a part of it, and piece by piece", async () => {
    await open("/form");
    expect(await call("browser_look", { as: "text" })).toContain("As a gift");
    // It stands still by now, and a page behind another that does draws nothing more by itself.
    await Bun.sleep(1_500);
    const asked = Date.now();
    expect(await call("browser_look", { as: "picture" })).toEndWith("[image]");
    expect(Date.now() - asked).toBeLessThan(5_000);
    const part = await call("browser_look", { part: "#size" });
    expect(part.split("\n").slice(1)).toEqual([
      expect.stringMatching(/^- listbox "Size" \[e\d+\]/),
      expect.stringMatching(/^ {2}- option "Small" \[e\d+\]/),
      expect.stringMatching(/^ {2}- option "Middle one" \[e\d+\]/),
      expect.stringMatching(/^ {2}- option "Large" \[e\d+\]/),
    ]);
    const whole = await call("browser_look", {});
    const lines = whole.split("\n").slice(1);
    expect((await call("browser_look", { from: 3 })).split("\n").slice(1)).toEqual(lines.slice(2));
  }, 30_000);

  test("a script answers with what it returns, and says how it failed", async () => {
    await open("/form");
    expect(
      await call("browser_script", { code: "return [1, { two: await Promise.resolve(2) }]" }),
    ).toBe(JSON.stringify([1, { two: 2 }], null, 1));
    expect(await call("browser_script", { code: "document.title" })).toBe("It returned nothing.");
    expect(await call("browser_script", { code: "null.x" })).toContain("FAILED TypeError");
    expect(
      await call("browser_script", { code: "await new Promise(() => {})", seconds: 0.3 }),
    ).toBe("FAILED The page does not answer: it is busy, or stopped.");
  }, 30_000);

  test("a mark that is gone, words that are not there and a page that is not are said plainly", async () => {
    await open("/form");
    expect(await steps({ do: "click", on: "e999999" })).toStartWith(
      "FAILED Step 1 of 1 was not done: e999999 is not on the page any more: look at it again.",
    );
    expect(await steps({ do: "click", on: "text=Nowhere" })).toContain(
      'Nothing on the page says "Nowhere".',
    );
    expect(await steps({ do: "click", on: "<>" })).toContain("is no mark (e12)");
    const gone = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const { host } = gone.url;
    await gone.stop(true);
    expect(await call("browser_open", { url: host })).toBe(
      "FAILED The page did not open: net::ERR_CONNECTION_REFUSED",
    );
  }, 30_000);

  test("a Stop is not kept waiting", async () => {
    await open("/form");
    const stop = new AbortController();
    const waits = call("browser_do", { steps: [{ do: "wait", seconds: 20 }] }, stop.signal);
    const began = Date.now();
    setTimeout(() => stop.abort(), 100);
    expect(await waits).toBe("FAILED Stopped.");
    expect(Date.now() - began).toBeLessThan(2_000);
    // And the tab is free again.
    expect(await title()).toBe("Order");
  }, 30_000);

  test("the person's tab is worked in where it is asked for, and stays; the chat's own go with it", async () => {
    const theirs = await app.open(`${site.url.origin}/form`);
    await Bun.sleep(300);
    const list = await call("browser_tabs", { find: "/form" });
    const [, name] = new RegExp(`^(u\\d+) "Order" ${site.url.origin}/form$`, "m").exec(list) ?? [];
    expect(name).toBeString();
    const taken = await call("browser_tabs", { use: name });
    expect(taken).toContain('- heading "Order"');
    await steps({ do: "type", on: "#name", text: "Mine" }, { do: "click", on: "text=Send" });
    const front = app.front();
    await browser.end();
    await Bun.sleep(300);
    const left = app.tabs().map(({ id }) => id);
    expect(left).toContain(theirs);
    expect(app.tabs().filter(({ url }) => url.includes("/form"))).toHaveLength(1);
    expect(app.front()).toBe(front);
    const line = await CdpConnection.open(
      (
        (await (await fetch(`${app.address()}/json/version`)).json()) as {
          webSocketDebuggerUrl: string;
        }
      ).webSocketDebuggerUrl,
    );
    const { sessionId } = await line.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: theirs,
      flatten: true,
    });
    const { result } = await line.send<{ result: { value: string } }>(
      "Runtime.evaluate",
      { expression: "document.querySelector('output').textContent" },
      sessionId,
    );
    expect(result.value).toContain('"name":"Mine"');
    line.close();
  }, 30_000);

  test("a helper beside the chat has tabs of its own: neither is told of the other's, and only its own go with it", async () => {
    const helper = browser.beside();
    const does = (name: string, params: object): Promise<string> =>
      call(name, params, undefined, helper);
    const at = (path: string) => ({ url: `${site.url.origin}${path}` });
    const theirs = await app.open(`${site.url.origin}/files`);
    await until(() => app.tabs().some(({ id, title }) => id === theirs && title === "Files"));
    const users = (list: string): readonly string[] => list.match(/^u\d+ .*$/gm) ?? [];
    const before = users(await call("browser_tabs", {}));
    const there = app.tabs().map(({ id }) => id);
    await Promise.all([open("/late"), does("browser_open", at("/leads"))]);
    const led = await does("browser_do", {
      steps: [{ do: "click", on: "text=In a tab of its own" }],
    });
    expect(led).toMatch(/perhaps by this page: t\d+/);
    // The one its page opened is its own, too.
    const chats = await call("browser_tabs", {});
    expect(users(chats)).toEqual(before);
    expect(chats).toMatch(/^t\d+ "Late"/m);
    expect(chats).not.toContain("/leads");
    const helpers = await does("browser_tabs", {});
    expect(helpers).toMatch(/^t\d+ "Leads"/m);
    expect(helpers).not.toContain("/late");

    // One of the user's that the helper was asked to work in is no other's meanwhile.
    const named = (list: string) => /^(u\d+) "Files"/m.exec(list)?.[1];
    const use = { use: named(chats) };
    await does("browser_tabs", { use: named(await does("browser_tabs", { find: "/files" })) });
    expect(await call("browser_tabs", use)).toBe(
      `FAILED Another agent of this chat works in ${use.use} now.`,
    );
    await helper.end();
    await until(() => app.tabs().length === there.length + 1);
    expect(app.tabs().map(({ id }) => id)).toEqual(expect.arrayContaining(there));
    expect(await call("browser_tabs", use)).toContain('"Files"');
  }, 30_000);

  test("a tab that is just being opened as its helper is stopped is closed too", async () => {
    await open("/form");
    const before = app.tabs().length;
    for (const ms of [0, 1, 2, 4, 8, 16, 32]) {
      const helper = browser.beside();
      const stop = new AbortController();
      const opens = call("browser_open", { url: `${site.url.origin}/leads` }, stop.signal, helper);
      await Bun.sleep(ms);
      stop.abort();
      await opens;
      await helper.end();
    }
    // Whatever would still come is there by then, and Chrome takes its time to close one that was just opened.
    await Bun.sleep(500);
    await until(() => app.tabs().length === before);
  }, 30_000);

  test("the server is asked where the browser is for a new tab, not for each call", async () => {
    const before = asked;
    await open("/form");
    await call("browser_look", {});
    await steps({ do: "click", on: "text=Send" });
    expect(asked).toBe(before + 1);
  }, 30_000);
});
