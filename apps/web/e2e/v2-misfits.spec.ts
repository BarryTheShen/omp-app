import type { Page } from "@playwright/test";
import { expect, realTest } from "./real-omp";

/**
 * The app's look at itself for what does not fit (`apps/ui/src/perf/misfits.ts`), on things put on the page for it: each
 * kind of fault is found, each of its exceptions is not. That the app's own screens have none is checked by every other
 * test (`real-omp.ts`).
 */
const LONG = "A thread with a very long name that says a lot";
const BOX = "position:absolute;font:14px/20px sans-serif;";
const ROUND = "width:28px;height:28px;padding:0;border-radius:9999px;";

/** One thing over the page, by itself, seen until the page was looked at. */
async function plant(page: Page, html: string): Promise<void> {
  await page.evaluate((inside) => {
    document.querySelector("#planted")?.remove();
    const planted = document.createElement("div");
    planted.id = "planted";
    planted.setAttribute("data-slot", "planted");
    planted.style.cssText =
      "position:fixed;inset:0;z-index:9999;background:Canvas;color:CanvasText";
    planted.innerHTML = inside;
    document.body.append(planted);
  }, html);
}

const FAULTS: readonly (readonly [name: string, kind: string, html: string])[] = [
  [
    "words that end at an edge",
    "cut",
    `<div style="${BOX}left:20px;top:20px;width:120px;overflow:hidden;white-space:nowrap">${LONG}</div>`,
  ],
  [
    "a line cut through its middle",
    "cut",
    `<div style="${BOX}left:20px;top:20px;width:300px;height:30px;overflow:hidden"><p style="margin:0">${LONG} ${LONG}</p></div>`,
  ],
  [
    "an ellipsis that leaves next to nothing",
    "cut",
    `<div style="${BOX}left:20px;top:20px;width:44px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${LONG}</div>`,
  ],
  [
    "a button cut at an edge",
    "cut",
    `<div style="${BOX}left:20px;top:20px;width:100px;height:40px;overflow:hidden"><button style="position:absolute;left:60px;width:80px" aria-label="Send">x</button></div>`,
  ],
  [
    "a count broken in two",
    "broken",
    `<div style="${BOX}left:20px;top:20px;width:30px">12 of 368</div>`,
  ],
  [
    "a word broken in its middle",
    "broken",
    `<div style="${BOX}left:20px;top:20px;width:52px;overflow-wrap:anywhere">Waiting on questions now</div>`,
  ],
  [
    "words squeezed into a column",
    "squeezed",
    `<div style="${BOX}left:20px;top:20px;width:80px">${LONG} and more of it</div>`,
  ],
  [
    "two buttons over each other",
    "covered",
    `<div style="${BOX}left:20px;top:20px;display:flex;width:90px"><button style="flex:none;width:70px">Allow</button><button style="flex:none;width:70px;margin-left:-20px">Deny</button></div>`,
  ],
  [
    "a row's own button over its words",
    "covered",
    `<button style="${BOX}left:20px;top:20px;width:200px;text-align:left">Rename this chat now</button><button aria-label="More" style="${BOX}left:60px;top:21px;width:24px">⋯</button>`,
  ],
  [
    "a button past the window's side",
    "off",
    `<button style="${BOX}right:-30px;top:20px;width:90px">Close</button>`,
  ],
  [
    "a button below the window",
    "off",
    `<button style="${BOX}left:20px;bottom:-12px;height:30px">Save</button>`,
  ],
  [
    "a choice that shows nothing",
    "empty",
    `<select style="${BOX}left:20px;top:20px"><option></option><option>One</option></select>`,
  ],
  [
    "a button with nothing on it",
    "empty",
    `<button style="${BOX}left:20px;top:20px;width:40px;height:30px"></button>`,
  ],
];

const FINE: readonly (readonly [name: string, html: string])[] = [
  [
    "a title that ends in an ellipsis",
    `<div style="${BOX}left:20px;top:20px;width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${LONG}</div>`,
  ],
  [
    "a text shortened to two lines",
    `<div style="${BOX}left:20px;top:20px;width:140px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2">${LONG} ${LONG}</div>`,
  ],
  [
    "code that scrolls sideways",
    `<pre style="${BOX}left:20px;top:20px;width:120px;overflow:auto">const everything = "${LONG}";</pre>`,
  ],
  [
    "a list that scrolls, its last row half in view",
    `<div style="${BOX}left:20px;top:20px;width:220px;height:50px;overflow:auto">${`<button style="display:block;height:30px">${LONG.slice(0, 20)}</button>`.repeat(5)}</div>`,
  ],
  [
    "an address broken anywhere, and a language without spaces",
    `<div style="${BOX}left:20px;top:20px;width:200px;overflow-wrap:anywhere">https://example.com/a/very/long/address/of/a/page</div><div style="${BOX}left:20px;top:120px;width:50px">聊天的问题</div>`,
  ],
  [
    "a row with a button of its own at its end",
    `<button style="${BOX}left:20px;top:20px;width:200px;text-align:left;padding-right:40px"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${LONG}</span></button><button aria-label="More" style="${BOX}left:190px;top:21px;width:24px">⋯</button>`,
  ],
  [
    "round buttons that touch, as the hours on a clock's face",
    `<button style="${BOX}${ROUND}left:20px;top:20px">1</button><button style="${BOX}${ROUND}left:40px;top:41px">2</button>`,
  ],
  [
    "a menu over the page's buttons, and a clear button in a field",
    `<button style="${BOX}left:20px;top:20px">Chats</button><div role="menu" style="${BOX}left:10px;top:10px;background:Canvas"><button role="menuitem">Rename</button></div><input style="${BOX}left:20px;top:120px;width:160px" value="words"><button aria-label="Clear" style="${BOX}left:150px;top:121px;width:20px;height:16px">×</button>`,
  ],
  [
    "the Agent Hub over the chat's buttons",
    `<button style="${BOX}left:20px;top:20px">Send</button><aside class="ag-drawer" style="${BOX}left:10px;top:10px;background:Canvas"><button>Stop</button></aside>`,
  ],
  [
    "a link that goes on in the next line, and another after its end",
    `<p style="${BOX}left:20px;top:20px;width:200px;margin:0">It waits for <a href="#a">${LONG.slice(0, 36)}</a>, then for <a href="#b">the backup</a>.</p>`,
  ],
  [
    "what a closed fold holds",
    `<details style="${BOX}left:20px;top:20px;width:200px;height:24px;overflow:hidden"><summary>Sent</summary><p style="width:30px">12 of 368</p><button>Open chat</button></details>`,
  ],
  [
    "what is put away, and what only a screen reader reads",
    `<button inert style="${BOX}right:-60px;top:20px">Close</button><div aria-hidden="true" style="${BOX}left:20px;top:20px;width:20px">12 of 368</div><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">${LONG}</span>`,
  ],
];

realTest("what does not fit is found, what is meant is not", async ({ realApp }) => {
  realTest.setTimeout(120_000);
  realApp.allowMisfit(/planted/);
  const page = await realApp.open();
  const planted = () => realApp.misfits.filter((one) => one.includes("planted"));
  const wrong: string[] = [];
  let before = 0;
  for (const [name, kind, html] of FAULTS) {
    // The same place is told of once a day.
    await page.evaluate(() => localStorage.removeItem("omp-app:misfits"));
    await plant(page, html);
    await expect
      .poll(() => planted().length, { timeout: 6_000 })
      .toBeGreaterThan(before)
      .catch(() => wrong.push(`not found: ${name}`));
    const found = planted().slice(before);
    before = planted().length;
    for (const one of found)
      if (!one.startsWith(`${kind}: `)) wrong.push(`${name} was found as: ${one}`);
  }
  await page.evaluate(() => localStorage.removeItem("omp-app:misfits"));
  for (const [name, html] of FINE) {
    await plant(page, html);
    // Two looks and the wait between them.
    await page.waitForTimeout(2_000);
    for (const one of planted().slice(before)) wrong.push(`${name} was found: ${one}`);
    before = planted().length;
  }
  expect(wrong).toEqual([]);
});

realTest("a look at a full page is taken in pieces shorter than a frame", async ({ realApp }) => {
  const page = await realApp.open({
    beforeLoad: (each) =>
      each.addInitScript(() => {
        const page = window as unknown as { __ompMisfits?: object; looks: unknown[] };
        page.looks = [];
        page.__ompMisfits = {
          everyMs: 300,
          stillMs: 300,
          looked: (look: unknown) => page.looks.push(look),
        };
      }),
  });
  // More than a chat, its list and a panel have in view.
  const parts = Array.from(
    { length: 3_000 },
    (_, at) => `<span style="float:left;width:16px;height:14px;overflow:hidden">${at % 10}</span>`,
  ).join("");
  await plant(page, `<div style="${BOX}font-size:9px;line-height:12px;inset:0">${parts}</div>`);
  const looks = () =>
    page.evaluate(() => {
      // Something changed, so the page is looked at again.
      document.querySelector("#planted")?.classList.toggle("again");
      return (
        window as unknown as { looks: { parts: number; pieces: number; ms: number }[] }
      ).looks.filter((look) => look.parts > 3_000);
    });
  await expect.poll(async () => (await looks()).length, { timeout: 30_000 }).toBeGreaterThan(6);
  const all = await looks();
  const middle = (of: (look: (typeof all)[number]) => number): number =>
    all.map(of).sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 99;
  console.log(
    `a look at ${all[0]?.parts} parts: ${middle((look) => look.ms)} ms in ${middle((look) => look.pieces)} pieces`,
  );
  // The page has its turn between two pieces. The longest one says how busy the computer was, not the look.
  expect(middle((look) => look.ms / look.pieces)).toBeLessThan(8);
});
