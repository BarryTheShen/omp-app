import type { Locator } from "@playwright/test";
import { expect, realTest, sendPrompt, startNewChat, waitForFiniteAnimations } from "./real-omp";

/**
 * Everything a button opens, and every page of Settings and of the dashboard, on a phone and on a computer: each is
 * opened, measured and closed again. Menus are found by what their buttons say of themselves, so a new one is looked at
 * without a line here. What it finds: what does not fit (words cut or squeezed, a control over another or out of the
 * window, a choice that shows nothing), a mark-up character shown as it is, and what Esc does not close.
 */
const SURFACES =
  ':is([role="menu"],[role="dialog"],[role="alertdialog"],[data-slot="select-content"],[data-slot="popover-content"]):visible';
const TRIGGERS =
  ':is([aria-haspopup],[data-slot$="-trigger"],button[aria-expanded]):visible:not([disabled],[aria-disabled="true"],[role="menuitem"])';
/** Of the choices of one place (Settings has 200), the first few are opened: they are one component. */
const CHOICES_OPENED = 3;

/** What does not fit in `surface`: what the app's own look finds (`apps/ui/src/perf/misfits.ts`), and a few things more. */
function misfits(surface: Locator): Promise<string[]> {
  return surface.evaluate((root) => {
    const app = (
      window as unknown as {
        __ompMisfits: {
          now(root: Element): { kind: string; place: string; px: number; words: string }[];
        };
      }
    ).__ompMisfits;
    const found = new Set(
      app
        .now(root)
        .map(({ kind, place, px, words }) => `${kind}: ${place} (${px} px): ${words.slice(0, 60)}`),
    );
    const wide = document.documentElement.scrollWidth - innerWidth;
    if (wide > 0) found.add(`the page is ${wide} px wider than the window`);
    const box = root.getBoundingClientRect();
    if (root !== document.body && (box.left < -1 || box.right > innerWidth + 1))
      found.add(`it goes past the window's side: ${box.left} to ${box.right} of ${innerWidth}`);
    if (root !== document.body && (box.top < -1 || box.bottom > innerHeight + 1))
      found.add(`it goes past the window's height: ${box.top} to ${box.bottom} of ${innerHeight}`);
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text !== null; text = texts.nextNode()) {
      const words = text.nodeValue ?? "";
      if (
        /(?<!`)`[^`]+`(?!`)/.test(words) &&
        text.parentElement?.closest("pre,code,textarea,script") == null
      )
        found.add(`a mark-up character shown as it is: ${words.trim().slice(0, 60)}`);
    }
    return [...found];
  });
}

for (const [device, width, height] of [
  ["the smallest phone", 320, 568],
  ["a phone", 390, 844],
  ["a phone on its side", 844, 390],
  ["a tablet", 768, 1024],
  ["a computer", 1280, 800],
] as const)
  realTest(
    `every menu, dialog and page fits on ${device}, and Esc closes it`,
    async ({ realApp, browser }) => {
      realTest.setTimeout(420_000);
      const phone = width < 640;
      const touch = width < 1_000;
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: touch,
        isMobile: touch,
      });
      const page = await realApp.open({ path: "/", context });
      const found: string[] = [];
      const opened = new Set<string>();
      const surfaces = page.locator(SURFACES);
      const dialogs = page.locator(':is([role="dialog"],[role="alertdialog"]):visible');
      const look = async (place: string, surface: Locator) => {
        await waitForFiniteAnimations(page);
        const wrong = await misfits(surface);
        if (wrong.length === 0) return;
        found.push(...wrong.map((each) => `${place}: ${each}`));
        await page.screenshot({
          path: `../../.data/screenshots/misfit-${width}-${place.replace(/\W+/g, "-").slice(-80)}.png`,
        });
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
        // Beside the panel, a narrower window has no room for the list.
        const show = page.getByRole("button", { name: "Show the chat list" });
        if (await show.isVisible()) await show.click();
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
