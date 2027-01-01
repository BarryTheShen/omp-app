import type { Page } from "@playwright/test";
import { messageBox, transcript, welcome } from "./middle";
import { expect, realTest, sendPrompt, startNewChat } from "./real-omp";

/**
 * The new UI's click-through tours (`apps/ui/src/tour`) on real omp: the "What's new" card offers them
 * once, the palette keeps them, and a tour waits for each thing it asks for (a key, a click on Next or Skip) before it
 * moves on.
 */
realTest.describe("new UI tours", () => {
  realTest.setTimeout(240_000);
  const card = (page: Page) => page.getByRole("region", { name: "What's new" });
  const palette = (page: Page) => page.getByRole("dialog", { name: "Palette", exact: true });
  const popover = (page: Page) => page.locator(".driver-popover");
  const list = (page: Page) => page.getByRole("dialog", { name: "What's new", exact: true });
  const heading = (page: Page) => popover(page).locator(".driver-popover-title");
  const startFromPalette = async (page: Page, title: string) => {
    await page.keyboard.press("Control+k");
    const search = palette(page).getByRole("combobox", { name: "Search the palette" });
    await search.fill(`Tour: ${title}`);
    await search.press("Enter");
    await expect(palette(page)).toBeHidden();
  };
  /** The tours the page has recorded as gone through to the end. */
  const doneTours = (page: Page) =>
    page.evaluate(() => {
      const kept: unknown = JSON.parse(localStorage.getItem("omp-app.ui.tours") ?? "null");
      return typeof kept === "object" && kept !== null && "done" in kept ? kept.done : undefined;
    });

  realTest(
    "the What's new card offers the tours once, and the palette keeps them",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await expect(card(page)).toBeVisible();
      await expect(card(page).getByRole("heading", { name: "New guided tours" })).toBeVisible();
      await card(page).getByRole("button", { name: "Later" }).click();
      await expect(card(page)).toBeHidden();

      await page.reload();
      await expect(page.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
      await expect(card(page)).toBeHidden();

      // The palette keeps every tour, oldest first: the What's new list's updates from the bottom, each with its tours.
      await page.getByRole("button", { name: "What's new", exact: true }).click();
      await expect(list(page)).toBeVisible();
      const listed: string[] = [];
      for (const update of (await list(page).getByRole("region").all()).reverse()) {
        const labels = await update
          .getByRole("button", { name: /^Take the tour: / })
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getAttribute("aria-label") ?? ""),
          );
        listed.push(...labels.map((label) => label.replace(/^Take the tour: /, "")));
      }
      await page.keyboard.press("Escape");
      await expect(list(page)).toBeHidden();
      await page.keyboard.press("Control+k");
      const search = palette(page).getByRole("combobox", { name: "Search the palette" });
      await search.fill("Tour:");
      // A search shows its first 30 matches, oldest first, and says how many more; any tour is found by its name.
      const offered = palette(page).getByRole("option");
      const shown = listed.slice(0, 30);
      await expect(offered).toHaveCount(shown.length);
      expect(
        (await offered.allTextContents()).map((text) => /Tour: (.+?)\s*\d+ min/.exec(text)?.[1]),
      ).toEqual(shown);
      if (listed.length > shown.length)
        await expect(
          palette(page).getByText(`${listed.length - shown.length} more matches, keep typing`),
        ).toBeVisible();
      const newest = listed.at(-1) ?? "";
      await search.fill(`Tour: ${newest}`);
      await expect(
        palette(page)
          .getByRole("option", { name: `Tour: ${newest}` })
          .first(),
      ).toBeVisible();

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("a tour goes on with each Next, and is taken at its end", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await startFromPalette(page, "Your chats");
    for (const title of ["Your chats", "Search chats", "A new chat"]) {
      await expect(heading(page)).toHaveText(title);
      await popover(page).getByRole("button", { name: "Next" }).click();
    }
    // Another app window is the desktop window's alone: a browser's tour leaves that step out.
    await expect(heading(page)).toHaveText("Light or dark");
    await popover(page).getByRole("button", { name: "Done" }).click();
    await expect(popover(page)).toHaveCount(0);
    await expect.poll(() => doneTours(page)).toEqual(["workspace-2026-10-30"]);

    expect(realApp.problems).toEqual([]);
  });

  realTest(
    "a tour of the message box has an empty New chat; at its end what was shown is back, and what stood in New chat",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const box = messageBox(page);
      await startNewChat(page);
      await sendPrompt(box, "hello");
      const reply = transcript(page).getByText("pong", { exact: true });
      await expect(reply).toBeVisible({ timeout: 120_000 });
      await startNewChat(page);
      await box.fill("not the tour's");
      await page.goBack();
      await expect(reply).toBeVisible();

      await startFromPalette(page, "The message box");
      await expect(heading(page)).toHaveText("Write here");
      await expect(welcome(page)).toBeVisible();
      await expect(box).toHaveValue("");
      await popover(page).getByRole("button", { name: "Close" }).click();
      await expect(popover(page)).toHaveCount(0);
      await expect(reply).toBeVisible();
      await startNewChat(page);
      await expect(box).toHaveValue("not the tour's");

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("Skip and close", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await startFromPalette(page, "The message box");

    await expect(heading(page)).toHaveText("Write here");
    await popover(page).getByRole("button", { name: "Next" }).click();
    await expect(heading(page)).toHaveText("omp's commands");
    await popover(page).getByRole("button", { name: "Skip" }).click();
    await expect(heading(page)).toHaveText("Mention a file");

    await popover(page).getByRole("button", { name: "Close" }).click();
    await expect(popover(page)).toHaveCount(0);
    // The page takes keys again: nothing of the tour is left holding them.
    await page.keyboard.press("Control+k");
    await expect(palette(page)).toBeVisible();

    expect(realApp.problems).toEqual([]);
  });

  realTest(
    "Skip shows the next step at once, even when the skipped step's action would have brought its target",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startFromPalette(page, "Themes");
      // Skipped, Settings stays shut, so the next step's tab never comes: the step shows centred, at once (#2774).
      await expect(heading(page)).toHaveText("Settings");
      await popover(page).getByRole("button", { name: "Skip" }).click();
      await expect(heading(page)).toHaveText("App", { timeout: 1_500 });
      await popover(page).getByRole("button", { name: "Next" }).click();
      await expect(heading(page)).toHaveText("All themes", { timeout: 1_500 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("a tour started from the palette waits for it to be opened", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await startFromPalette(page, "Palette, shortcuts and settings");

    // The palette that started the tour is still closing as the tour begins; that does not count as opened.
    await expect(heading(page)).toHaveText("The palette");
    await page.keyboard.press("Control+k");
    await expect(heading(page)).toHaveText("Filter the results");
    await page.keyboard.press("Escape");
    await expect(heading(page)).toHaveText("Keyboard shortcuts");

    expect(realApp.problems).toEqual([]);
  });

  /** Marks every tour offered with the card's Later, then takes `ids` back out: as after an update that brought them. */
  const afterUpdate = async (page: Page, ids: readonly string[]) => {
    await card(page).getByRole("button", { name: "Later" }).click();
    await page.evaluate((brought) => {
      const kept = JSON.parse(localStorage.getItem("omp-app.ui.tours") ?? "{}") as {
        offered?: string[];
        done?: string[];
      };
      kept.offered = (kept.offered ?? []).filter((id) => !brought.includes(id));
      localStorage.setItem("omp-app.ui.tours", JSON.stringify(kept));
    }, ids);
    await page.reload();
    await expect(page.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
  };

  realTest(
    "after updates, the card names their new tours and shows them one after another",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await afterUpdate(page, ["notes-2026-10-30", "inbox-2026-10-30"]);
      await expect(card(page).getByRole("heading", { name: "New in 2 updates" })).toBeVisible();
      await expect(card(page).getByRole("listitem")).toHaveText([
        "Notices above the message box",
        "Your inbox",
      ]);

      await card(page).getByRole("button", { name: "Take the tours" }).click();
      await expect(card(page)).toBeHidden();
      await expect(heading(page)).toHaveText("omp's short notices");
      await expect(popover(page).locator(".driver-popover-progress-text")).toHaveText(
        "Tour 1 of 2 · step 1 of 1",
      );
      await popover(page).getByRole("button", { name: "Next tour" }).click();
      await expect(heading(page)).toHaveText("The inbox");
      await page.getByRole("button", { name: "Inbox" }).click();
      await expect(heading(page)).toHaveText("Return to a chat");
      await popover(page).getByRole("button", { name: "Done" }).click();
      await expect(popover(page)).toHaveCount(0);
      await expect.poll(() => doneTours(page)).toEqual(["notes-2026-10-30", "inbox-2026-10-30"]);

      // Offered once: a reload shows no card for them.
      await page.reload();
      await expect(page.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
      await expect(card(page)).toBeHidden();

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "What's new lists every update, newest first, and takes any of its tours again",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await card(page).getByRole("button", { name: "Later" }).click();

      await page.getByRole("button", { name: "What's new", exact: true }).click();
      await expect(list(page)).toBeVisible();
      // Newest first, by the time each update came.
      const came = await list(page)
        .getByRole("region")
        .locator("time")
        .evaluateAll((times) =>
          times.map((time) => Date.parse(time.getAttribute("datetime") ?? "")),
        );
      expect(came.length).toBeGreaterThan(1);
      expect(came.every((when, index) => index === 0 || when <= (came[index - 1] ?? when))).toBe(
        true,
      );

      await list(page).getByRole("button", { name: "Take the tour: Your inbox" }).click();
      await expect(list(page)).toBeHidden();
      await expect(heading(page)).toHaveText("The inbox");
      await page.getByRole("button", { name: "Inbox" }).click();
      await popover(page).getByRole("button", { name: "Done" }).click();
      await expect(popover(page)).toHaveCount(0);

      // The palette opens it too, and a tour taken shows as taken.
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+k");
      const search = palette(page).getByRole("combobox", { name: "Search the palette" });
      await search.fill("What's new");
      await search.press("Enter");
      await expect(list(page)).toBeVisible();
      // A tour's own row, inside its update.
      const tourRow = (title: string) =>
        list(page).getByRole("region").getByRole("listitem").filter({ hasText: title });
      await expect(tourRow("Your inbox")).toContainText("Completed");
      await expect(tourRow("Your model menu")).not.toContainText("Completed");

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "on a phone, What's new fits its screen: no update's text or tour button runs past the list",
    async ({ realApp, browser }) => {
      const context = await browser.newContext({
        viewport: { width: 402, height: 874 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await realApp.open({ path: "/", context });
      await page.keyboard.press("Control+k");
      const search = palette(page).getByRole("combobox", { name: "Search the palette" });
      await search.fill("What's new");
      await search.press("Enter");
      await expect(list(page)).toBeVisible();
      expect(await list(page).evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(
        true,
      );
      await expect(
        list(page)
          .getByRole("button", { name: /^Take the tour/ })
          .first(),
      ).toBeInViewport({ ratio: 1 });
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest("the What's new tour opens the list from its button", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await startFromPalette(page, "Updates and their tours");
    await expect(heading(page)).toHaveText("All updates in one place");
    await page.getByRole("button", { name: "What's new", exact: true }).click();
    await expect(heading(page)).toHaveText("Repeat a tour");
    await popover(page).getByRole("button", { name: "Done" }).click();
    await expect(popover(page)).toHaveCount(0);
    await expect(list(page)).toBeVisible();

    expect(realApp.problems).toEqual([]);
  });
});
