import { gzipSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";
import {
  chats,
  FILES,
  type Hand,
  LONG_TURN,
  lists,
  MORE_FILES,
  opened,
  threads,
  type Where,
} from "./zz-screens";

/**
 * Where the web app has each word, icon and box of each screen, so the desktop app's can be held against it
 * (`../app/places*.test.ts`, `../app/compare.ts`): the same steps (`../app/screens.ts`), the same server content, the same
 * window size. It runs among the web's own tests (copied to `apps/web/e2e/`, with the list of screens as `zz-screens.ts`)
 * and prints each screen as `PLACE <name> <part> <of> <gzip in base64>`.
 */
const [width = 1600, height = 900] = (process.env.OMP_PLACES_SIZE ?? "1600x900").split("x").map(Number);
const LIGHT = process.env.OMP_PLACES_LIGHT === "1";
realTest.use({
  seedSessions: 30,
  seedLongTurn: LONG_TURN,
  seedWorkspace: { files: FILES, gitRepo: true },
  serverEnv: { OMP_APP_DEVICE_ACCESS: "1" },
});
realTest.describe.configure({ mode: "parallel" });

/** Every word, icon, named control and drawn box of the page, with its place. */
function look(): unknown {
  type Rect = { x: number; y: number; w: number; h: number };
  const out: unknown[] = [];
  const round = (value: number): number => Math.round(value * 10) / 10;
  const placed = (rect: Rect) => ({ x: round(rect.x), y: round(rect.y), w: round(rect.w), h: round(rect.h) });
  const ofBox = (box: DOMRect): Rect => ({ x: box.left, y: box.top, w: box.width, h: box.height });
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // Words that let a click through are seen all the same.
  const all = document.createElement("style");
  all.textContent = "* { pointer-events: auto !important }";
  document.head.append(all);
  const colours = new Map<string, string>();
  /** A colour of any kind as "#aarrggbb"; empty for none. */
  const ink = (css: string): string => {
    const known = colours.get(css);
    if (known !== undefined) return known;
    let made = "";
    if (canvas !== null) {
      canvas.canvas.width = 1;
      canvas.canvas.height = 1;
      canvas.fillStyle = "#000";
      canvas.fillStyle = css;
      canvas.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 0] = canvas.getImageData(0, 0, 1, 1).data;
      if (a > 0) made = `#${[a, r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    }
    colours.set(css, made);
    return made;
  };
  /** The sheet a menu lays over the page to catch the next click has nothing in it to see. */
  const clear = (element: Element): boolean =>
    getComputedStyle(element).opacity === "0" ||
    element.childElementCount === 0 && element.textContent === "" && ink(getComputedStyle(element).backgroundColor) === "" && element instanceof HTMLDivElement;
  const onTop = (element: Element, rect: Rect): boolean => {
    for (const part of [0.5, 0.1, 0.9]) {
      const at = document.elementsFromPoint(rect.x + rect.w * part, rect.y + rect.h / 2).find((one) => !clear(one));
      if (at !== undefined && (element.contains(at) || at.contains(element))) return true;
    }
    return false;
  };
  /** Its place, cut by what clips it but not by what scrolls it (`out`: scrolled out of sight); null: not seen at all. */
  const seen = (element: Element, rect: Rect): { at: Rect; out: boolean; opacity: number } | null => {
    let { x, y } = rect;
    let right = rect.x + rect.w;
    let bottom = rect.y + rect.h;
    let away = false;
    let opacity = 1;
    let fixed = false;
    let scrolled = false;
    for (let up: Element | null = element; up !== null; up = up.parentElement) {
      const style = getComputedStyle(up);
      opacity *= Number(style.opacity);
      if (style.visibility === "hidden" || opacity < 0.05) return null;
      if (away || fixed) continue;
      if (up !== element || style.overflowX === "hidden") {
        const box = up.getBoundingClientRect();
        const scrolls =
          (/auto|scroll/.test(style.overflowY) && up.scrollHeight > up.clientHeight + 1) ||
          (/auto|scroll/.test(style.overflowX) && up.scrollWidth > up.clientWidth + 1);
        if (scrolls) {
          scrolled = true;
          if (Math.min(right, box.right) - Math.max(x, box.left) < 1 || Math.min(bottom, box.bottom) - Math.max(y, box.top) < 1)
            away = true;
        } else if (!scrolled && (style.overflowX !== "visible" || style.overflowY !== "visible")) {
          x = Math.max(x, box.left);
          y = Math.max(y, box.top);
          right = Math.min(right, box.right);
          bottom = Math.min(bottom, box.bottom);
        }
      }
      if (style.position === "fixed") fixed = true;
    }
    // A pixel is what a screen reader's words stand in.
    if (right - x < 1.5 || bottom - y < 1.5) return null;
    if (!away && (right < 1 || bottom < 1 || x > innerWidth - 1 || y > innerHeight - 1)) away = true;
    return { at: { x, y, w: right - x, h: bottom - y }, out: away, opacity };
  };
  const more = (found: { out: boolean; opacity: number }) => ({
    ...(found.out ? { out: true } : {}),
    ...(found.opacity < 0.99 ? { opacity: found.opacity } : {}),
  });
  /** On screen it must be the thing under the pointer, or another lies over it; what a dialog dims is left out. */
  const dialogs = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter(
    (each) =>
      each.getBoundingClientRect().width > 0 &&
      (getComputedStyle(each).position === "fixed" || each.closest('[data-slot$="dialog-frame"]') !== null),
  );
  // The one in front: the page has them in the order they were made in, not the one they lie in.
  const over =
    dialogs.findLast((each) => {
      const { x, y, width, height } = each.getBoundingClientRect();
      return each.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }) ?? dialogs.at(-1);
  const shown = (element: Element, found: { at: Rect; out: boolean } | null): boolean => {
    if (found === null) return false;
    if (over !== undefined && !over.contains(element) && element.closest("[data-side], [role=menu], [role=listbox]") === null)
      return false;
    return found.out || onTop(element, found.at);
  };
  const says = (element: Element) => {
    const style = getComputedStyle(element);
    return {
      px: Number.parseFloat(style.fontSize),
      leading: Number.parseFloat(style.lineHeight),
      weight: Number(style.fontWeight),
      color: ink(style.color),
      ...(element.closest("a[href]") !== null ? { link: true } : {}),
      ...(/mono/i.test(style.fontFamily.split(",")[0] ?? "") ? { mono: true } : {}),
    };
  };
  const blocks = new Map<Element, { text: string; pieces: number }>();
  const formulas = new Set<Element>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    // A formula is one sign, as the desktop app has it.
    const formula = node.parentElement?.closest(".katex") ?? null;
    if (formula !== null && formulas.has(formula)) continue;
    if (formula !== null) formulas.add(formula);
    const said = formula === null ? (node.textContent ?? "") : "\uFFFC";
    const text = said.replace(/\s+/g, " ").trim();
    const parent = formula === null ? node.parentElement : formula.parentElement;
    if (text === "" || parent === null || parent.closest("script, style, noscript, svg") !== null) continue;
    const range = document.createRange();
    range.selectNodeContents(formula ?? node);
    const rect = ofBox(range.getBoundingClientRect());
    if (rect.w < 1 || rect.h < 1) continue;
    const found = seen(parent, rect);
    if (found === null || !shown(parent, found)) continue;
    let block: Element = parent;
    while (block.parentElement !== null && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement;
    const whole = blocks.get(block) ?? { text: "", pieces: 0 };
    blocks.set(block, { text: `${whole.text}${said}`, pieces: whole.pieces + 1 });
    out.push({ text, ...placed(found.at), ...more(found), ...says(parent), of: [...blocks.keys()].indexOf(block) });
  }
  // A paragraph of several pieces (a link, a strong word), as one: the desktop app draws it so.
  for (const [at, [block, { text, pieces }]] of [...blocks].entries()) {
    if (pieces < 2) continue;
    const range = document.createRange();
    range.selectNodeContents(block);
    const found = seen(block, ofBox(range.getBoundingClientRect()));
    if (found === null) continue;
    out.push({ whole: text.replace(/\s+/g, " ").trim(), ...placed(found.at), ...more(found), ...says(block), block: at });
  }
  for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    if (["checkbox", "radio", "file", "hidden"].includes(field.type)) continue;
    const found = seen(field, ofBox(field.getBoundingClientRect()));
    if (found === null || !shown(field, found)) continue;
    // Its words, not the box round them: an area's stand at its top.
    if (field.tagName === "TEXTAREA") {
      const style = getComputedStyle(field);
      found.at.y += Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.paddingTop);
      found.at.h = Number.parseFloat(style.lineHeight) * field.value.split("\n").length;
    }
    const words = field.value === "" ? field.placeholder : field.value;
    const hint = field.value === "";
    const color = ink(getComputedStyle(field, hint ? "::placeholder" : undefined).color);
    if (words !== "") out.push({ field: words, hint, ...placed(found.at), ...more(found), ...says(field), color });
  }
  for (const element of document.querySelectorAll(
    "button, a[href], input, textarea, select, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=treeitem]",
  )) {
    const rect = ofBox(element.getBoundingClientRect());
    if (rect.w < 2 || rect.h < 2) continue;
    const found = seen(element, rect);
    if (found === null || !shown(element, found)) continue;
    const name =
      element.getAttribute("aria-label") ??
      ((element as HTMLInputElement).placeholder || (element.textContent ?? "").replace(/\s+/g, " ").trim());
    out.push({ control: name, ...placed(found.at), ...more(found) });
  }
  for (const icon of document.querySelectorAll("svg")) {
    const rect = ofBox(icon.getBoundingClientRect());
    if (rect.w < 2 || rect.h < 2) continue;
    const found = seen(icon, rect);
    if (found === null || !shown(icon, found)) continue;
    const name = [...icon.classList].filter((each) => /^lucide-/.test(each)).at(-1)?.slice(7) ?? (icon.classList.contains("dv-svg") ? "window-close" : "");
    out.push({ icon: name, ...placed(found.at), ...more(found), color: ink(getComputedStyle(icon).color) });
  }
  for (const element of document.body.querySelectorAll("*")) {
    if (element.closest("svg") !== null) continue;
    const style = getComputedStyle(element);
    const fill = ink(style.backgroundColor);
    const sides = (["Top", "Right", "Bottom", "Left"] as const).filter(
      (side) => Number.parseFloat(style[`border${side}Width`]) > 0 && ink(style[`border${side}Color`]) !== "",
    );
    if (fill === "" && sides.length === 0) continue;
    const rect = ofBox(element.getBoundingClientRect());
    if (rect.w < 1 || rect.h < 1) continue;
    const found = seen(element, rect);
    if (found === null || !shown(element, found)) continue;
    out.push({
      box: true,
      ...placed(found.at),
      ...more(found),
      fill,
      line: sides[0] === undefined ? "" : ink(style[`border${sides[0]}Color`]),
      sides: sides.join(""),
      radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
    });
  }
  all.remove();
  return out;
}

/** The places of what `name` means now, the innermost elements with it, from the top. */
function finds([source, flags, exact, part, height]: [string, string, boolean, string, number]): {
  x: number;
  y: number;
}[] {
  const pattern = new RegExp(source, flags);
  const plain = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
  const fits = (text: string): boolean => text !== "" && (exact ? text === source : pattern.test(text));
  const place = (selector: string): DOMRect | undefined =>
    [...document.querySelectorAll(selector)].map((each) => each.getBoundingClientRect()).find((box) => box.width > 0);
  const list = place("nav[aria-label=Chats]");
  const rail = place("nav[aria-label='Side panel']");
  const side = place("[aria-label='Side panel']:not(nav)");
  const left = list?.right ?? 0;
  const right = side?.left ?? rail?.left ?? innerWidth;
  const none = { x: 1, y: 1, r: 0, b: 0 };
  const area =
    part === "list"
      ? { x: 0, y: 0, r: left, b: innerHeight }
      : part === "rail"
        ? { x: rail?.left ?? 0, y: 0, r: innerWidth, b: innerHeight }
        : part === "panel"
          ? side === undefined
            ? none
            : { x: side.left, y: 0, r: side.right, b: innerHeight }
          : part === "main"
            ? { x: left, y: 0, r: right, b: innerHeight }
            : part === "box"
              ? { x: left, y: innerHeight - height, r: right, b: innerHeight }
              : { x: 0, y: 0, r: innerWidth, b: innerHeight };
  const found: { element: Element; x: number; y: number }[] = [];
  for (const element of document.querySelectorAll("body *")) {
    const own = [element.getAttribute("aria-label"), (element as HTMLInputElement).placeholder, (element as HTMLInputElement).value];
    if (![...own, element.textContent].some((text) => typeof text === "string" && fits(plain(text)))) continue;
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    let opacity = 1;
    let [x0, y0, x1, y1] = [Math.max(0, box.left), Math.max(0, box.top), Math.min(innerWidth, box.right), Math.min(innerHeight, box.bottom)];
    for (let up: Element | null = element; up !== null; up = up.parentElement) {
      const style = getComputedStyle(up);
      opacity *= Number(style.opacity);
      if (style.visibility === "hidden") opacity = 0;
      if (up !== element && style.overflowY !== "visible") {
        const clip = up.getBoundingClientRect();
        [x0, y0, x1, y1] = [Math.max(x0, clip.left), Math.max(y0, clip.top), Math.min(x1, clip.right), Math.min(y1, clip.bottom)];
      }
    }
    const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
    if (opacity < 0.05 || x1 - x0 < 2 || y1 - y0 < 2 || x < area.x || x > area.r || y < area.y || y > area.b) continue;
    const top = document.elementFromPoint(x, y);
    if (top === null || !(element.contains(top) || top.contains(element))) continue;
    found.push({ element, x, y });
  }
  return found
    .filter(({ element }) => !found.some((other) => other.element !== element && element.contains(other.element)))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map(({ x, y }) => ({ x, y }));
}

const WAITING = /^(?:Reading|Loading|Connecting|Waiting|Looking|Fetching|Checking|Counting)\b[^.]*…/;
const KEYS: Readonly<Record<string, string>> = {
  ctrl: "Control",
  shift: "Shift",
  alt: "Alt",
  Return: "Enter",
  BackSpace: "Backspace",
  slash: "/",
};

function handOn(page: Page): Hand & { readonly all: string[] } {
  const missed: string[] = [];
  const all = async (name: string | RegExp, where: Where) =>
    page.evaluate(finds, [
      typeof name === "string" ? name : name.source,
      typeof name === "string" ? "" : name.flags,
      typeof name === "string",
      where.in ?? "",
      150,
    ] as [string, string, boolean, string, number]);
  const until = async <T>(what: string, find: () => Promise<T | undefined>, within = 8_000): Promise<T> => {
    const end = Date.now() + within;
    for (;;) {
      const found = await find();
      if (found !== undefined) return found;
      if (Date.now() > end) throw new Error(`${what}: not within ${within / 1000} s`);
      await page.waitForTimeout(80);
    }
  };
  const one = async (name: string | RegExp, where: Where): Promise<{ x: number; y: number }> => {
    let last: { x: number; y: number } | undefined;
    return until(
      `${String(name)}${where.in === undefined ? "" : ` in the ${where.in}`}`,
      async () => {
        const now = (await all(name, where)).at(where.at ?? 0);
        const still = now !== undefined && last !== undefined && now.x === last.x && now.y === last.y;
        last = now;
        return still ? now : undefined;
      },
      where.within,
    );
  };
  const box = () => page.getByRole("textbox", { name: "Message", exact: true }).last();
  return {
    all: missed,
    async press(name, where = {}) {
      const at = await one(name, where);
      await page.mouse.move(at.x, at.y);
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(250);
    },
    async hover(name, where = {}) {
      const at = await one(name, where);
      await page.mouse.move(at.x, at.y);
      await page.waitForTimeout(300);
    },
    async sees(name, where = {}) {
      await one(name, where);
    },
    async gone(name, where = {}) {
      await until(`gone: ${String(name)}`, async () => ((await all(name, where)).length === 0 ? true : undefined), where.within);
    },
    there: async (name, where = {}) => (await all(name, where)).length > 0,
    read: (pattern) =>
      until(
        String(pattern),
        async () => {
          const words = await page.evaluate(() => document.body.innerText);
          const found = [...words.matchAll(new RegExp(pattern.source, "g"))].at(-1);
          return found === undefined ? undefined : (found[1] ?? found[0]);
        },
        20_000,
      ),
    async key(...keys) {
      for (const key of keys)
        await page.keyboard.press(
          key
            .split("+")
            .map((part) => KEYS[part] ?? part)
            .join("+"),
        );
      await page.waitForTimeout(250);
    },
    async type(words) {
      await page.keyboard.type(words);
      await page.waitForTimeout(150);
    },
    async newChat() {
      await startNewChat(page);
      await expect(box()).toHaveAttribute("data-live", "true", { timeout: 90_000 });
    },
    async say(words) {
      await box().click();
      await box().fill(words);
      await box().press("Enter");
      await expect(box()).toHaveValue("", { timeout: 20_000 });
    },
    rest: (ms) => page.waitForTimeout(ms),
    down: async () => {
      await page.mouse.move(600, 500);
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(600);
    },
    async tell(name) {
      if (!/pointed at/.test(name)) await page.mouse.move(800, 2);
      await page.waitForTimeout(900);
      await until(
        "nothing waits",
        async () =>
          (await page.evaluate(() => document.body.innerText)).split("\n").some((line) => WAITING.test(line.trim()))
            ? undefined
            : true,
        25_000,
      ).catch(() => undefined);
      const text = gzipSync(JSON.stringify(await page.evaluate(look))).toString("base64");
      const file = name.replaceAll(/[^\w]+/g, "-");
      const parts = text.match(/.{1,220}/g) ?? [];
      for (const [at, part] of parts.entries()) console.log(`PLACE ${file} ${at} ${parts.length} ${part}`);
    },
    missed(name, why) {
      console.log(`MISSED ${name}: ${why}`);
      missed.push(`${name}: ${why}`);
    },
  };
}

for (const [name, go, files] of [
  ["what opens", opened, FILES],
  ["lists", lists, FILES],
  ["chats", chats, FILES],
  ["threads", threads, MORE_FILES],
] as const)
  realTest.describe(name, () => {
    realTest.use({ seedWorkspace: { files, gitRepo: true } });
    realTest(`the places of ${name}`, async ({ realApp, browser }) => {
      realTest.setTimeout(2_400_000);
      const context = await browser.newContext({ viewport: { width, height } });
      // As the installed app has it: a browser tab keeps some keys for itself, and the page then words them otherwise.
      await context.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
      realApp.allowProblem(/./);
      const page = await realApp.open({ path: "/", context });
      const hand = handOn(page);
      await page.waitForTimeout(3_000);
      await hand.press(LIGHT ? /^Light/ : /^Dark/, { in: "list", at: -1 });
      await go(hand);
      expect(hand.all).toEqual([]);
    });
  });
