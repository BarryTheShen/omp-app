/** The bar in a real page of a real Chrome, pressed by the person and worked around by the chat. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserFrame, ThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { AppLine } from "./app-line";
import { type PersonsPage, personsPage, until } from "./bar-rig";
import { type BarOf, TabBars } from "./bars";
import { CdpConnection } from "./cdp";
import type { CdpCall } from "./chat-line";
import { OwnTabs } from "./own-tabs";
import type { RelaySide } from "./relay-side";
import { findChrome, ServerBrowser } from "./server-browser";

const chrome = findChrome(process.env);
const inChrome = test.skipIf(chrome === null);
const MAIL: BarOf = { chat: ThreadId.parse("mail"), title: "Mail rules", paused: false };

let folder: string;
let browser: ServerBrowser;
let address: string;
/** The person, and what a test looks at: a connection that the bars know nothing of. */
let person: CdpConnection;
/** What the app heard from the bars. */
const heard: string[] = [];
let line: AppLine;
/** The line to the browser is cut. */
let cut = false;
let bars: TabBars;

/** Pages with a form of their own. */
const FORMS: Readonly<Record<string, string>> = {
  "/choices": `<select><option disabled>Choose<option>A<option>B</select><input type=checkbox checked>
    <iframe srcdoc="<input>"></iframe>`,
  "/search": "<textarea>boats</textarea>",
};

/** A page that lets no script or style of others in, with a button and another site's frame under the bar. */
const site: Bun.Server<undefined> = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const { pathname, search } = new URL(request.url);
    const form = FORMS[pathname];
    if (form !== undefined)
      return new Response(`<!doctype html><title>${pathname}${search}</title>${form}`, {
        headers: { "content-type": "text/html" },
      });
    if (pathname === "/frame")
      return new Response("<!doctype html><style>body { background: #0a0 }</style>", {
        headers: { "content-type": "text/html" },
      });
    const frame = `<iframe src="http://localhost:${site.port}/frame"></iframe>`;
    const below = pathname === "/framed" ? frame : "<button>Save and continue</button>";
    return new Response(
      `<!doctype html><title>${pathname}</title><label>Rule name <input id=name></label>${below}
       <style>button, iframe { position: fixed; inset: auto 0 0 0; width: 100%; height: 120px; border: 0 }</style>
       <script>let presses = 0; for (const type of ["pointerdown", "mousedown", "click"])
         document.addEventListener(type, () => { presses += 1; });</script>`,
      {
        headers: {
          "content-type": "text/html",
          "content-security-policy":
            "default-src 'self' http://localhost:*; script-src 'unsafe-inline'; style-src 'unsafe-inline'; require-trusted-types-for 'script'",
        },
      },
    );
  },
});

beforeAll(async () => {
  if (chrome === null) return;
  folder = await mkdtemp(join(tmpdir(), "omp-app-bars-"));
  browser = new ServerBrowser({
    chrome,
    profileDir: join(folder, "profile"),
    downloadsDir: join(folder, "downloads"),
    port: 0,
    noSandbox: true,
  });
  await browser.start();
  const about = (await (await fetch(`${browser.address()}/json/version`)).json()) as {
    webSocketDebuggerUrl: string;
  };
  address = about.webSocketDebuggerUrl;
  person = await CdpConnection.open(address);
  // Chrome itself in the relay's place, which calls the page of tab `x` `PAGEx`.
  const side: RelaySide = {
    look: async () => ({ running: true, info: {} }),
    tabs: async () => [],
    open: (_query, { receive, ended }) => {
      const socket = new WebSocket(address);
      const opened = new Promise((done) => socket.addEventListener("open", done));
      socket.addEventListener("message", ({ data }) => receive(String(data)));
      socket.addEventListener("close", ended);
      return {
        send: (data) => void opened.then(() => socket.send(String(data).replace('"PAGE', '"'))),
        close: () => socket.close(),
      };
    },
  };
  line = new AppLine(() => (cut ? null : side));
  bars = new TabBars({
    line,
    secret: "test",
    pressed: (chat, press) => void heard.push(`${chat} ${press}`),
    used: (tab) => void heard.push(`used ${tab}`),
    navigated: (tab) => void heard.push(`next page in ${tab}`),
    opened: (chat, url) => void heard.push(`${chat} opens ${new URL(url).pathname}`),
    changed: () => void heard.push("changed"),
    said: () => undefined,
  });
}, 60_000);

afterAll(async () => {
  bars?.close();
  line?.close();
  person?.close();
  await browser?.stop();
  await site.stop(true);
  if (folder !== undefined) await removeTree(folder);
});

/** A tab with a page of the site. */
async function page(path: string): Promise<PersonsPage & { readonly tab: string }> {
  const { targetId } = await person.send<{ targetId: string }>("Target.createTarget", {
    url: `${site.url.origin}${path}`,
  });
  const made = await personsPage(person, targetId);
  await until("the page", () =>
    made.evaluate(`document.title === "${path}" && document.readyState === "complete"`),
  );
  return { ...made, tab: targetId };
}

const hears = (what: string) => until(what, () => heard.includes(what));
const reads: CdpCall = { method: "Runtime.callFunctionOn" };

inChrome(
  "the bar names the chat and what it does, and its buttons are the person's alone",
  async () => {
    heard.length = 0;
    const { tab, evaluate, shows, press, bar } = await page("/form");
    bars.at(tab, MAIL, reads);
    await shows("“Mail rules”");
    await shows("Reading the page");
    await evaluate("document.querySelector('#name').focus()");
    bars.at(tab, MAIL, { method: "Input.insertText", params: { text: "a" } });
    await shows("Typing in “Rule name”");
    await until("the app has the words", () => bars.says(tab) === "Typing in “Rule name”");

    await press(await shows("Take over"));
    await hears("mail take");
    await shows("Paused. You have control.");
    await press(await shows("Continue"));
    await hears("mail give");
    await press(await shows("Stop"));
    await hears("mail stop");
    const stopping = await bar();
    expect([...stopping.keys()]).toEqual(["“Mail rules”", "Stopping…"]);
    // The page under the bar got none of it.
    expect(await evaluate<number>("presses")).toBe(0);
    bars.end(MAIL.chat);
    await until("no bar", async () => (await bar()).size === 0);
  },
);

inChrome(
  "the chat works on the page as if the bar were not there, and takes its pictures without it",
  async () => {
    heard.length = 0;
    const { tab, evaluate, shows, press, send } = await page("/covered");
    bars.at(tab, MAIL, reads);
    const over = await shows("Take over");
    const under = `document.elementFromPoint(${over.x}, ${over.y})?.nodeName`;
    expect(await evaluate<string>(under)).toBe("BUTTON");
    // What lies under the bar's own button is pressed by the chat, as soon as the bar knows of it.
    const presses = (at: object): CdpCall => ({
      method: "Input.dispatchMouseEvent",
      params: { type: "mousePressed", ...at },
    });
    expect(bars.lets(tab, presses({ x: 2, y: 2 }))).toBe(true);
    expect(bars.lets(tab, presses(over))).toBe(false);
    await hears("changed");
    expect(bars.lets(tab, presses(over))).toBe(true);
    bars.at(tab, MAIL, presses(over));
    await press(over);
    expect(await evaluate<number>("presses")).toBe(3);
    expect(heard).toEqual(["changed"]);

    const clip = { x: over.x - 2, y: over.y - 12, width: 4, height: 4, scale: 1 };
    const shot = async () =>
      (await send<{ data: string }>("Page.captureScreenshot", { clip, format: "png" })).data;
    const shown = await shot();
    const done = bars.at(tab, MAIL, { method: "Page.captureScreenshot" });
    const without = await shot();
    done?.();
    await until("the bar again", async () => (await shot()) === shown);
    expect(without).not.toBe(shown);
    bars.end(MAIL.chat);
    await until("the page alone", async () => (await shot()) === without);
  },
);

inChrome(
  "once the chat does nothing, a press on the bar counts also over another site's frame",
  async () => {
    heard.length = 0;
    const { tab, evaluate, shows, press } = await page("/framed");
    bars.at(tab, MAIL, reads);
    await shows("Working in this tab");
    const stop = await shows("Stop");
    expect(
      await evaluate<string>(`document.elementFromPoint(${stop.x}, ${stop.y})?.nodeName`),
    ).toBe("DIV");
    await press(stop);
    await hears("mail stop");
    bars.end(MAIL.chat);
  },
);

inChrome(
  "the bar is there again in the next page, where the person moved it, and goes with the chat",
  async () => {
    heard.length = 0;
    const { tab, shows, mouse, send, bar } = await page("/first");
    bars.at(tab, MAIL, reads);
    await shows("Working in this tab");
    const name = await shows("“Mail rules”");
    const held = { button: "left", buttons: 1, clickCount: 1 };
    await mouse("mouseMoved", name);
    await mouse("mousePressed", name, held);
    await mouse("mouseMoved", { x: name.x + 40, y: name.y - 200 }, held);
    await mouse("mouseReleased", { x: name.x + 40, y: name.y - 200 }, held);
    const moved = await shows("“Mail rules”");
    expect([Math.round(moved.x - name.x), Math.round(moved.y - name.y)]).toEqual([40, -200]);

    await send("Page.navigate", { url: `${site.url.origin}/second` });
    await hears(`next page in ${tab}`);
    expect(await shows("“Mail rules”")).toEqual(moved);
    // The person types in the page; what the chat types there is not theirs.
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a" });
    await hears(`used ${tab}`);
    bars.end(MAIL.chat);
    await until("no bar", async () => (await bar()).size === 0);
  },
);

inChrome(
  "what the person presses while the line is cut is heard before the chat goes on, also by the next server",
  async () => {
    heard.length = 0;
    const { tab, shows, press, bar } = await page("/form");
    bars.at(tab, MAIL, reads);
    await press(await shows("Take over"));
    await hears("mail take");
    bars.pause(MAIL.chat, true);
    bars.pause(MAIL.chat, false);
    await shows("Take over");
    expect(bars.asked(MAIL.chat)).toBe(true);

    const pressed = async (button: string, then: string) => {
      const at = await shows(button);
      cut = true;
      line.close();
      heard.length = 0;
      await press(at);
      await shows(then);
      // While the browser is away the chat is told just that.
      expect(bars.asked(MAIL.chat)).toBe(true);
      cut = false;
      expect(bars.asked(MAIL.chat)).toBe(false);
      expect(heard).toEqual([]);
      await hears("changed");
      expect(bars.asked(MAIL.chat)).toBe(true);
    };
    await pressed("Take over", "Paused. You have control.");
    expect(heard).toEqual(["mail take", "changed"]);
    bars.pause(MAIL.chat, true);
    await pressed("Continue", "Take over");
    expect(heard).toEqual(["mail give", "changed"]);
    bars.pause(MAIL.chat, false);
    // Nothing was pressed: nothing is heard.
    cut = true;
    line.close();
    heard.length = 0;
    cut = false;
    bars.asked(MAIL.chat);
    await hears("changed");
    expect(heard).toEqual(["changed"]);

    await pressed("Stop", "Stopping…");
    expect(heard).toEqual(["mail stop", "changed"]);
    // A server that starts anew finds the bar of the one before, and what was pressed in it.
    line.close();
    heard.length = 0;
    const next = new TabBars({
      line,
      secret: "test",
      pressed: (chat, what) => void heard.push(`next: ${chat} ${what}`),
      used: () => undefined,
      navigated: () => undefined,
      opened: () => undefined,
      changed: () => void heard.push("next: changed"),
      said: () => undefined,
    });
    next.resume(tab, MAIL);
    await hears("next: changed");
    expect(heard).toContain("next: mail stop");
    next.end(MAIL.chat);
    bars.end(MAIL.chat);
    await until("no bar", async () => (await bar()).size === 0);
  },
  20_000,
);

inChrome(
  "a press of before is nothing to a chat that comes later, and nobody but the person presses",
  async () => {
    heard.length = 0;
    const { tab, shows, press, send } = await page("/form");
    bars.at(tab, MAIL, reads);
    await press(await shows("Stop"));
    await hears("mail stop");
    line.close();
    bars.end(MAIL.chat);
    heard.length = 0;
    bars.at(tab, { ...MAIL, title: "Later" }, reads);
    await shows("“Later”");
    await shows("Working in this tab");
    expect(heard).toEqual([]);

    // The chat's own script, in every world there is in the page.
    for (let contextId = 1; contextId < 40; contextId += 1)
      await send("Runtime.evaluate", {
        contextId,
        expression: `for (const name of Object.getOwnPropertyNames(globalThis)) if (name.startsWith("ompAppBar"))
          for (const say of ["x", "null", '{"t":"forgotten"}', '{"t":"give"}', '{"t":"give","key":"k"}'])
            try { globalThis[name](say) } catch {}`,
      }).catch(() => undefined);
    await Bun.sleep(200);
    expect(heard).toEqual([]);
    bars.end(MAIL.chat);
  },
);

inChrome(
  "no page hides the bar or takes it out, and a picture that nobody finishes does not either",
  async () => {
    const { tab, evaluate, shows, send, bar } = await page("/form");
    await evaluate(`document.head.append(Object.assign(document.createElement("style"), { textContent:
      "div[popover] { display: none !important; visibility: hidden !important; translate: 0 -900px !important; scale: 0 !important; mask-image: linear-gradient(transparent, transparent) !important; }" }));
      document.addEventListener("beforetoggle", (event) => event.preventDefault(), true)`);
    const nothing = (await send<{ data: string }>("Page.captureScreenshot")).data;
    const isSeen = async () =>
      (await send<{ data: string }>("Page.captureScreenshot")).data !== nothing;
    bars.at(tab, MAIL, reads);
    const title = await shows("“Mail rules”");
    expect(title.y).toBeGreaterThan(100);
    expect(await isSeen()).toBe(true);

    await evaluate(`new MutationObserver(() => document.querySelector("div[popover]")?.remove())
      .observe(document.documentElement, { childList: true })`);
    await evaluate(`globalThis.comes = 0; new MutationObserver((all) => {
      for (const { addedNodes } of all) comes += addedNodes.length; })
      .observe(document.documentElement, { childList: true }); document.querySelector("div[popover]")?.remove()`);
    await Bun.sleep(2_500);
    const comes = await evaluate<number>("comes");
    expect(comes).toBeGreaterThan(1);
    expect(comes).toBeLessThan(5);
    bars.end(MAIL.chat);

    const other = await page("/second");
    bars.at(other.tab, MAIL, reads);
    await other.shows("Working in this tab");
    const look = async () => (await other.send<{ data: string }>("Page.captureScreenshot")).data;
    const before = await look();
    bars.at(other.tab, MAIL, { method: "Page.captureScreenshot" });
    await until("hidden", async () => (await look()) !== before);
    await Bun.sleep(5_500);
    expect(await look()).toBe(before);
    bars.end(MAIL.chat);
    await until("no bar", async () => (await bar()).size === 0);
  },
  30_000,
);

inChrome(
  "a page that a press of the chat opens in a new tab is the chat's, and one the person opens is not",
  async () => {
    const { tab, evaluate, shows, press, send } = await page("/form");
    await evaluate(`document.body.prepend(Object.assign(document.createElement("a"),
      { href: "/other", target: "_blank", rel: "noopener", textContent: "Open", style: "display: block; padding: 30px" }))`);
    bars.at(tab, MAIL, reads);
    await shows("“Mail rules”");
    const link = { x: 40, y: 40 };
    heard.length = 0;
    // The new tab is in front at once, and the page behind it answers no more.
    void press(link).catch(() => undefined);
    await hears(`used ${tab}`);
    await Bun.sleep(500);
    await send("Page.bringToFront");
    bars.at(tab, MAIL, {
      method: "Input.dispatchMouseEvent",
      params: { type: "mousePressed", ...link },
    });
    void press(link).catch(() => undefined);
    await hears("mail opens /other");
    expect(heard.filter((each) => each.includes("opens"))).toHaveLength(1);
    bars.end(MAIL.chat);
  },
);

inChrome(
  "the app sees what a tab holds, also one behind another, and closes it",
  async () => {
    const tabs = new OwnTabs(line);
    const { tab, evaluate } = await page("/form");
    await page("/in-front");
    expect(await tabs.filled(tab)).toBe(false);
    await evaluate("document.querySelector('#name').value = 'Ada'");
    expect(await tabs.filled(tab)).toBe(true);
    // As it came, as the person left it, and a search that was sent.
    const form = async (path: string, does = "") => {
      const made = await page(path);
      await made.evaluate(does);
      return tabs.filled(made.tab);
    };
    const within = "document.querySelector('iframe').contentDocument";
    expect(await form("/choices")).toBe(false);
    expect(await form("/choices", "document.querySelector('select').value = 'B'")).toBe(true);
    expect(await form("/choices", "document.querySelector('input').checked = false")).toBe(true);
    expect(await form("/choices", `${within}.querySelector('input').value = 'A'`)).toBe(true);
    expect(await form("/search?q=boats")).toBe(false);

    const pictures: BrowserFrame[] = [];
    const stop = tabs.watch(tab, (picture) => pictures.push(picture));
    await until("a picture", () => pictures.length > 0);
    const [picture] = pictures;
    expect(picture?.width).toBeGreaterThan(300);
    expect(
      Buffer.from(picture?.data ?? "", "base64")
        .subarray(0, 2)
        .toString("hex"),
    ).toBe("ffd8");
    // After a cut they go on by themselves.
    line.close();
    await evaluate("document.body.style.background = 'blue'");
    await until("a picture after the cut", () => pictures.length > 1);
    pictures.length = 1;
    // A chat's own film goes on beside them.
    const film = await page("/filmed");
    let frames = 0;
    const off = person.on(({ method }) => {
      if (method === "Page.screencastFrame") frames += 1;
    });
    await film.send("Page.startScreencast", { format: "jpeg" });
    await until("its first frame", () => frames > 0);
    tabs.films(film.tab, true);
    const beside: BrowserFrame[] = [];
    const end = tabs.watch(film.tab, (picture) => beside.push(picture));
    await until("a picture beside it", () => beside.length > 0);
    end();
    off();
    await tabs.show(tab);
    // The next one comes once the page has changed.
    await evaluate("document.body.style.background = 'red'");
    await until("the page as it is now", () => pictures.length > 1);
    stop();
    expect(new Set(pictures.map(({ data }) => data)).size).toBe(pictures.length);

    await tabs.show(tab);
    await until("in front", () => evaluate("document.visibilityState === 'visible'"));
    await tabs.close(tab);
    await until("closed", async () => {
      const { targetInfos } = await person.send<{ targetInfos: { targetId: string }[] }>(
        "Target.getTargets",
      );
      return !targetInfos.some(({ targetId }) => targetId === tab);
    });
    // A tab that is gone holds more than nothing: none is closed for it.
    expect(await tabs.filled(tab)).toBe(true);
  },
  20_000,
);
