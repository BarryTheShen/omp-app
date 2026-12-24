import type { Locator } from "@playwright/test";
import { expect, realTest, sendPrompt, startNewChat, waitForFiniteAnimations } from "./real-omp";

/**
 * Everything a button opens, and every page of Settings and of the dashboard, on a phone and on a computer: each is
 * opened, measured and closed again. Menus are found by what their buttons say of themselves, so a new one is looked at
 * without a line here. What it finds: words cut or past an edge, words squeezed into a column of a word or two a line, a
 * control over another, a choice that shows nothing, a mark-up character shown as it is, and what Esc does not close.
 */
const SURFACES =
  ':is([role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"],[data-slot="popover-content"]):visible';
const TRIGGERS =
  ':is([aria-haspopup],[data-slot$="-trigger"],button[aria-expanded]):visible:not([disabled],[aria-disabled="true"],[role="menuitem"])';
/** Of the choices of one place (Settings has 200), the first few are opened: they are one component. */
const CHOICES_OPENED = 3;

/** What does not fit in `surface`. */
function misfits(surface: Locator): Promise<string[]> {
  return surface.evaluate((root) => {
    const found = new Set<string>();
    const say = (element: Element) => {
      const label = element.getAttribute("aria-label");
      const words = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
      return `<${element.tagName.toLowerCase()}${label === null ? "" : ` "${label}"`}> ${words}`;
    };
    const overflow = (element: Element, axis: "X" | "Y") =>
      getComputedStyle(element)[`overflow${axis}`];
    /** The part of `element` its scrolling and clipping parents leave to see, and whether one scrolls sideways. */
    const seen = (element: Element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      const box = { left, right, top, bottom, sideways: false };
      for (let up = element.parentElement; up !== null; up = up.parentElement) {
        const [x, y] = [overflow(up, "X"), overflow(up, "Y")];
        if (x === "visible" && y === "visible") continue;
        const edge = up.getBoundingClientRect();
        if (x === "auto" || x === "scroll") box.sideways ||= up.scrollWidth > up.clientWidth;
        box.left = Math.max(box.left, edge.left);
        box.right = Math.min(box.right, edge.right);
        box.top = Math.max(box.top, edge.top);
        box.bottom = Math.min(box.bottom, edge.bottom);
      }
      return box;
    };
    const wide = document.documentElement.scrollWidth - innerWidth;
    if (wide > 0) found.add(`the page is ${wide} px wider than the window`);
    const box = root.getBoundingClientRect();
    if (root !== document.body && (box.left < -1 || box.right > innerWidth + 1))
      found.add(`it goes past the window's side: ${box.left} to ${box.right} of ${innerWidth}`);
    if (root !== document.body && (box.top < -1 || box.bottom > innerHeight + 1))
      found.add(`it goes past the window's height: ${box.top} to ${box.bottom} of ${innerHeight}`);

    const controls: { element: HTMLElement; box: ReturnType<typeof seen> }[] = [];
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (rect.width < 2 || rect.height < 2 || style.visibility === "hidden") continue;
      if (style.opacity === "0" || element.closest('.sr-only,[aria-hidden="true"],svg') !== null)
        continue;
      const part = seen(element);
      if (part.right - part.left < 2 || part.bottom - part.top < 2) continue;
      const words = [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? "")
        .join("")
        .trim();
      const control = element.matches("button,a[href],input,select,textarea,[role=switch]");
      if (control) controls.push({ element, box: part });
      if (element.matches('[data-slot="select-trigger"]') && element.innerText.trim() === "")
        found.add(`a choice that shows nothing: ${say(element)}`);
      if (words === "") continue;
      if (!part.sideways && (rect.right > part.right + 1 || rect.left < part.left - 1))
        found.add(`words cut at an edge (${rect.left} to ${rect.right}): ${say(element)}`);
      if (style.overflowX === "hidden" && style.textOverflow !== "ellipsis") {
        if (element.scrollWidth > element.clientWidth + 1)
          found.add(`words cut at the side: ${say(element)}`);
      }
      if (style.overflowY === "hidden" && style.webkitLineClamp === "none") {
        if (element.scrollHeight > element.clientHeight + 2)
          found.add(`words cut below: ${say(element)}`);
      }
      if (/`[^`]+`/.test(words) && element.closest("pre,code,textarea") === null)
        found.add(`a mark-up character shown as it is: ${say(element)}`);
      if (style.display !== "inline" && rect.width < 130) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
        if (lines > 4) found.add(`words in a column ${rect.width} px wide: ${say(element)}`);
      }
    }
    for (const [at, one] of controls.entries())
      for (const other of controls.slice(at + 1)) {
        if (one.element.contains(other.element) || other.element.contains(one.element)) continue;
        const across =
          Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left);
        const down =
          Math.min(one.box.bottom, other.box.bottom) - Math.max(one.box.top, other.box.top);
        if (across > 3 && down > 3)
          found.add(`one control over another: ${say(one.element)} and ${say(other.element)}`);
      }
    return [...found];
  });
}

for (const [device, width, height] of [
  ["a phone", 390, 844],
  ["a computer", 1280, 800],
] as const)
  realTest(
    `every menu, dialog and page fits on ${device}, and Esc closes it`,
    async ({ realApp, browser }) => {
      realTest.setTimeout(420_000);
      const phone = width < 640;
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: phone,
        isMobile: phone,
      });
      const page = await realApp.open({ path: "/", context });
      const found: string[] = [];
      const opened = new Set<string>();
      const surfaces = page.locator(SURFACES);
      const dialogs = page.locator(':is([role="dialog"],[role="alertdialog"]):visible');
      const look = async (place: string, surface: Locator) => {
        await waitForFiniteAnimations(page);
        for (const each of await misfits(surface)) found.push(`${place}: ${each}`);
      };
      /** Esc, until only `left` surfaces are open. */
      const close = async (place: string, left: number) => {
        for (let turn = 0; turn < 4 && (await surfaces.count()) > left; turn += 1) {
          await page.keyboard.press("Escape");
          await expect
            .poll(() => surfaces.count(), { timeout: 1_500 })
            .toBeLessThanOrEqual(left)
            .catch(() => undefined);
        }
        if ((await surfaces.count()) > left) found.push(`${place}: Esc does not close it`);
      };
      /** Opens what each button of `scope` offers, once by its name, and what those open in their turn. */
      const openAll = async (place: string, scope: Locator, depth: number) => {
        const base = await surfaces.count();
        const triggers = await scope.locator(TRIGGERS).elementHandles();
        let choices = 0;
        for (const trigger of triggers) {
          const said = await trigger
            .evaluate((node) => {
              const each = node as HTMLElement;
              // Without a size or a pointer it is opened by something else (a message's menu, by holding the message).
              const pressed =
                getComputedStyle(each).pointerEvents !== "none" && each.offsetWidth > 1;
              return {
                name: (each.getAttribute("aria-label") ?? each.innerText).trim().slice(0, 50),
                choice: each.matches('[data-slot="select-trigger"]'),
                expanded: each.getAttribute("aria-expanded"),
                there: each.isConnected && pressed,
              };
            })
            .catch(() => null);
          if (said === null || !said.there) continue;
          const name = `${place} → ${said.name}`;
          if (opened.has(name) || (said.choice && ++choices > CHOICES_OPENED)) continue;
          opened.add(name);
          await trigger
            .click({ timeout: 3_000 })
            .catch(() => found.push(`${name}: not to be clicked`));
          const over = await expect
            .poll(() => surfaces.count(), { timeout: 1_000 })
            .toBeGreaterThan(base)
            .then(
              () => true,
              () => false,
            );
          if (!over) {
            // It opens in its place (a fold), or did what it does at once. A fold is put back: the list of chats is one.
            await look(name, scope);
            const now = await trigger.getAttribute("aria-expanded").catch(() => null);
            if (now !== null && now !== said.expanded)
              await trigger.click({ timeout: 3_000 }).catch(() => undefined);
            continue;
          }
          const surface = surfaces.last();
          await look(name, surface);
          const further = await surface
            .locator('[role="menuitem"]:visible:not([aria-disabled="true"])')
            .evaluateAll((all: HTMLElement[]) =>
              all
                .filter(
                  (each) => each.hasAttribute("aria-haspopup") || /…$/.test(each.innerText.trim()),
                )
                .map((each) => each.innerText.trim()),
            );
          for (const item of further) {
            const step = `${name} → ${item}`;
            if (opened.has(`item ${item}`)) continue;
            opened.add(`item ${item}`);
            if ((await surfaces.count()) <= base) await trigger.click({ timeout: 3_000 });
            // The menu goes as its dialog comes; a menu of its own comes beside it.
            const [talks, menus] = await Promise.all([
              dialogs.count(),
              page.getByRole("menu").count(),
            ]);
            await surface.getByRole("menuitem", { name: item, exact: true }).first().click();
            await expect
              .poll(
                async () =>
                  (await dialogs.count()) > talks || (await page.getByRole("menu").count()) > menus,
                { message: `${step} opens something`, timeout: 3_000 },
              )
              .toBe(true)
              .catch(() => found.push(`${step}: it opens nothing`));
            await look(step, surfaces.last());
            if (depth > 0) await openAll(step, surfaces.last(), depth - 1);
            await close(step, base);
          }
          await close(name, base);
        }
      };

      const box = page.getByRole("textbox", { name: "Message", exact: true }).first();
      const words =
        "a question with rather a long name so that the chat's title has no room for it";
      if (phone) {
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
        await box.fill(words);
        await page.getByRole("button", { name: "Send" }).tap();
      } else {
        await startNewChat(page);
        await sendPrompt(box, words);
      }
      await expect(page.getByText("pong").first()).toBeVisible({ timeout: 60_000 });
      const whole = page.locator("body");
      await look("a chat", whole);
      await openAll("a chat", whole, 1);

      const drawer = async () => {
        if (phone) await page.getByRole("button", { name: "Chats", exact: true }).tap();
      };
      const list = page.getByRole("navigation", { name: "Chats" });
      if (phone) {
        await drawer();
        await look("the chat list", whole);
        await openAll("the chat list", whole, 1);
      } else {
        // A row has its menu only under the pointer.
        const row = list
          .getByRole("listitem")
          .filter({ hasText: words.slice(0, 20) })
          .last();
        await row.hover();
        await openAll("a chat's row", row, 1);
        expect([...opened]).toContain("a chat's row → More");
      }
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Settings" });
      const sections = sheet.getByRole("navigation", { name: "Settings sections" });
      await look("Settings", sheet);
      // The app's own page is there at once, omp's with its answer.
      await expect(sections.getByRole("button").nth(10)).toBeVisible();
      const pages = await sections.getByRole("button").allInnerTexts();
      for (const [at, each] of pages.entries()) {
        const name = each.split("\n")[0] ?? each;
        const back = sheet.getByRole("button", { name: "Settings", exact: true });
        if (phone && (await back.isVisible())) await back.tap();
        await sections.getByRole("button").nth(at).click();
        await openAll(`Settings → ${name}`, sheet, 1);
        await look(`Settings → ${name}`, sheet);
      }
      await close("Settings", 0);

      await drawer();
      await page.getByRole("button", { name: "Dashboard", exact: true }).click();
      const dashboard = page.locator('[data-tour="dashboard"]');
      await look("Dashboard", whole);
      await openAll("Dashboard", dashboard, 1);
      for (const tab of await dashboard.getByRole("tab").all()) {
        const name = (await tab.innerText()).trim();
        await tab.click();
        await look(`Dashboard → ${name}`, whole);
        await openAll(`Dashboard → ${name}`, dashboard, 1);
      }
      expect(opened.size).toBeGreaterThan(40);
      expect(found).toEqual([]);
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
