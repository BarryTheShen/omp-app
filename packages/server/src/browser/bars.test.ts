/** The bar in a real page of a real Chrome, pressed by the person and worked around by the chat. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { type PersonsPage, personsPage, until } from "./bar-rig";
import { type BarOf, TabBars } from "./bars";
import { CdpConnection } from "./cdp";
import type { CdpCall } from "./chat-line";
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
let bars: TabBars;

/** A page that lets no script or style of others in, with a button and another site's frame under the bar. */
const site: Bun.Server<undefined> = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const { pathname } = new URL(request.url);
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
  bars = new TabBars({
    side: () => side,
    pressed: (chat, press) => void heard.push(`${chat} ${press}`),
    used: (tab) => void heard.push(`used ${tab}`),
    changed: () => void heard.push("changed"),
  });
}, 60_000);

afterAll(async () => {
  bars?.close();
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

    await press(await shows("Take over"));
    await hears("mail take");
    await shows("Paused. You have control.");
    await press(await shows("Continue"));
    await hears("mail give");
    await press(await shows("Stop"));
    await hears("mail stop");
    expect((await bar()).size).toBe(0);
    // The page under the bar got none of it.
    expect(await evaluate<number>("presses")).toBe(0);
    bars.end(MAIL.chat);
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
    await until("the next page", async () => (await bar()).size > 0);
    expect(await shows("“Mail rules”")).toEqual(moved);
    // The person types in the page; what the chat types there is not theirs.
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a" });
    await hears(`used ${tab}`);
    bars.end(MAIL.chat);
    await until("no bar", async () => (await bar()).size === 0);
  },
);
