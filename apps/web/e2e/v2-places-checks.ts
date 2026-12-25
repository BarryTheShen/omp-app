import type { Page } from "@playwright/test";
import { chatList, chatRow, messageBox, transcript, welcome } from "./middle";
import { expect, realTest } from "./real-omp";

/** The chat is the one shown: its messages stand in the middle, and its row, no other, is marked. */
async function shows(page: Page, title: string): Promise<void> {
  await expect(chatRow(page, title)).toHaveAttribute("aria-current", "true", { timeout: 120_000 });
  await expect(chatList(page).locator('[aria-current="true"]')).toHaveCount(1);
  await expect(transcript(page).getByText(title)).toBeVisible({ timeout: 60_000 });
}

/** New chat is the one shown, and no row is marked. */
async function showsNewChat(page: Page): Promise<void> {
  await expect(welcome(page)).toBeVisible({ timeout: 120_000 });
  await expect(chatList(page).locator('[aria-current="true"]')).toHaveCount(0);
}

/** Deletes a chat from its row's menu. */
async function deleteChat(page: Page, title: string): Promise<void> {
  const row = chatList(page).getByRole("listitem").filter({ hasText: title });
  await row.hover();
  await row.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete this chat?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(chatRow(page, title)).toHaveCount(0, { timeout: 30_000 });
}

/**
 * One place at a time in the middle of the window (`apps/ui/src/place`), and the browser's own back and forward between
 * them, on real omp. In Chromium and in WebKit, whose history is its own.
 */
export function definePlaces(engine: string): void {
  realTest.describe(`new UI places, back and forward, in ${engine}`, () => {
    realTest.setTimeout(240_000);
    realTest.use({ seedSessions: 3 });

    realTest(
      "a chat takes the place of the one before, with what was typed in each; back and forward go through them, after a reload too",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        const box = messageBox(page);
        // The app begins at New chat, ready to type.
        await showsNewChat(page);
        await expect(box).toBeFocused();
        await box.fill("for a new chat");

        await chatRow(page, "Seeded chat 1").click();
        await shows(page, "Seeded chat 1");
        await expect(box).toBeFocused();
        await expect(box).toHaveValue("");
        await box.fill("for the first");
        await chatRow(page, "Seeded chat 2").click();
        await shows(page, "Seeded chat 2");
        await expect(box).toHaveValue("");

        // What lies under it, New chat with words in its box, is out of sight whole.
        const seen = await page.evaluate(() => {
          const under = [...document.querySelectorAll<HTMLElement>("[data-middle] [data-hidden]")];
          const parts = under.flatMap((layer) => [layer, ...layer.querySelectorAll("*")]);
          return [
            under.length,
            parts.filter((part) => part.checkVisibility({ visibilityProperty: true })).length,
          ];
        });
        expect(seen).toEqual([1, 0]);

        const address = page.url();
        await page.goBack();
        await shows(page, "Seeded chat 1");
        await expect(box).toHaveValue("for the first");
        await expect(box).toBeFocused();
        await page.goBack();
        await showsNewChat(page);
        await expect(box).toHaveValue("for a new chat");
        await expect(box).toBeFocused();
        await page.goForward();
        await shows(page, "Seeded chat 1");

        // A reload stays where it was, and the way goes on from there in both directions.
        await page.reload();
        await shows(page, "Seeded chat 1");
        await expect(box).toHaveValue("for the first");
        await page.goForward();
        await shows(page, "Seeded chat 2");
        await page.goBack();
        await shows(page, "Seeded chat 1");
        await page.goBack();
        await showsNewChat(page);
        await expect(box).toHaveValue("for a new chat");
        // The place is the page's own: its address names none.
        expect(page.url()).toBe(address);
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a deleted chat is passed over on the way back and forward, and one that is shown leaves New chat in its place",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        for (const title of ["Seeded chat 1", "Seeded chat 2", "Seeded chat 3"]) {
          await chatRow(page, title).click();
          await shows(page, title);
        }
        await deleteChat(page, "Seeded chat 2");
        await shows(page, "Seeded chat 3");
        await page.goBack();
        await shows(page, "Seeded chat 1");
        await page.goForward();
        await shows(page, "Seeded chat 3");

        await deleteChat(page, "Seeded chat 3");
        await showsNewChat(page);
        await expect(messageBox(page)).toBeFocused();
        await page.goBack();
        await shows(page, "Seeded chat 1");
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "back closes what lies over the app and stays in the chat; the next one goes back",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await chatRow(page, "Seeded chat 1").click();
        await shows(page, "Seeded chat 1");
        await chatRow(page, "Seeded chat 2").click();
        await shows(page, "Seeded chat 2");

        await page.getByRole("button", { name: "Settings", exact: true }).click();
        const settings = page.getByRole("dialog", { name: "Settings" });
        await expect(settings).toBeVisible({ timeout: 30_000 });
        await page.goBack();
        await expect(settings).toHaveCount(0);
        await shows(page, "Seeded chat 2");
        await page.goBack();
        await shows(page, "Seeded chat 1");
        // What was gone back from is still ahead.
        await page.goForward();
        await shows(page, "Seeded chat 2");
        expect(realApp.problems).toEqual([]);
      },
    );
  });
}
