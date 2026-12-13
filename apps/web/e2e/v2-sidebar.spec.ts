import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * The new UI's chat list and the rest of kitty's pane keys (`apps/ui`, under `/v2/`) on real omp: the list follows new
 * chats and running turns, search, pins, chats waiting for you, and swap, resize and equalize.
 */
realTest.describe("new UI chat list and pane keys", () => {
  realTest.setTimeout(240_000);
  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const boxes = (page: Page) => page.getByRole("textbox", { name: "Message" });

  async function newChat(page: Page): Promise<void> {
    await startNewChat(page);
    await expect(boxes(page).first()).toHaveAttribute("placeholder", /^Message /, {
      timeout: 120_000,
    });
  }

  realTest(
    "a new chat joins the list and shows as running while omp answers; a question puts it under Needs you",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await newChat(page);
      // The chat has its row from its first message on, named by it; omp writes its file with the first reply.
      await boxes(page).fill("hello");
      await boxes(page).press("Enter");
      const row = chats(page).getByRole("button", { name: /^hello/ });
      await expect(row).toHaveAccessibleName("hello, open in a window", { timeout: 60_000 });

      await boxes(page).fill("stream_steady");
      await boxes(page).press("Enter");
      await expect(row).toHaveAccessibleName(/^hello, running/, { timeout: 60_000 });
      await expect(row).toHaveAccessibleName("hello, open in a window", { timeout: 90_000 });

      await boxes(page).fill("ask_user");
      await boxes(page).press("Enter");
      const waiting = chats(page).getByRole("region", { name: "Needs you" });
      await expect(waiting.getByRole("button", { name: /^hello, waiting for you/ })).toBeVisible({
        timeout: 60_000,
      });
      // Answering takes it off the list of chats waiting for you.
      const questions = page.getByRole("dialog", { name: "Questions from omp" });
      await questions.getByRole("radio", { name: "Postgres" }).click();
      await questions.getByRole("button", { name: "Submit" }).click();
      await expect(waiting).toHaveCount(0, { timeout: 60_000 });

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat another page started is named by its first message while its first reply runs, not New chat (#2825)",
    async ({ realApp }) => {
      const first = await realApp.open({ path: "/" });
      const other = await realApp.open({ path: "/" });
      await newChat(first);
      // A first reply held open: omp writes the chat's file only once it ends, so the server has no title for it.
      await boxes(first).fill("stream_held naming question");
      await boxes(first).press("Enter");
      await expect(
        chats(other).getByRole("button", { name: /^stream_held naming question, running/ }),
      ).toBeVisible({ timeout: 60_000 });
      await writeFile(join(realApp.agentDir, "release-held-reply"), "");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest.describe("with two saved chats", () => {
    realTest.use({ seedSessions: 2 });

    realTest(
      "search narrows the list, and a pinned chat comes first, also after a reload",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        const search = chats(page).getByRole("searchbox", { name: "Search chats" });
        await search.fill("chat 2");
        await expect(chats(page).getByRole("button", { name: "Seeded chat 2" })).toBeVisible();
        await expect(chats(page).getByRole("button", { name: "Seeded chat 1" })).toHaveCount(0);
        await search.fill("");

        const row = chats(page).getByRole("listitem").filter({ hasText: "Seeded chat 1" });
        await row.hover();
        await row.getByRole("button", { name: "Pin" }).click();
        const pinned = chats(page).getByRole("region", { name: "Pinned" });
        await expect(pinned.getByRole("button", { name: "Seeded chat 1" })).toBeVisible();

        await page.reload();
        await expect(pinned.getByRole("button", { name: "Seeded chat 1" })).toBeVisible({
          timeout: 60_000,
        });
        await pinned.getByRole("listitem").filter({ hasText: "Seeded chat 1" }).hover();
        await pinned.getByRole("button", { name: "Unpin" }).click();
        await expect(pinned).toHaveCount(0);
        await expect(
          chats(page)
            .getByRole("region", { name: "Chats" })
            .getByRole("button", { name: "Seeded chat 1" }),
        ).toBeVisible();

        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "on a phone held sideways (874 × 402, touch) the list keeps its chats on screen beside the What's new card, and Settings is reached by scrolling",
      async ({ realApp, browser }) => {
        const context = await browser.newContext({
          viewport: { width: 874, height: 402 },
          hasTouch: true,
          isMobile: true,
        });
        const page = await realApp.open({ path: "/", context });
        await expect(page.getByRole("region", { name: "What's new" })).toBeVisible({
          timeout: 60_000,
        });
        await expect(chats(page).getByRole("button", { name: "Seeded chat 1" })).toBeInViewport({
          ratio: 1,
        });
        const settings = chats(page).getByRole("button", { name: "Settings" });
        await settings.scrollIntoViewIfNeeded();
        await expect(settings).toBeInViewport({ ratio: 1 });
        await settings.tap();
        await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
        expect(realApp.problems).toEqual([]);
        await context.close();
      },
    );

    realTest(
      "a chat picked from the list, and New chat, put the caret in the pane's message box",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        const box = boxes(page);
        await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
        await expect(box).toBeFocused();
        // The window shows a chat now: the next pick and New chat each open in a workspace of their own (#2831).
        await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
        await expect(box).toBeFocused();
        await expect(box).toHaveAttribute("placeholder", /^Message /, { timeout: 120_000 });
        await startNewChat(page);
        await expect(box).toBeFocused();
        await page.keyboard.type("typed at once");
        await expect(box).toHaveValue("typed at once");

        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a running chat stays above a chat that is not running, though the other's last message is newer",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
        await expect(boxes(page)).toHaveAttribute("placeholder", /^Message /, { timeout: 120_000 });
        await boxes(page).fill("keep going stream_steady");
        await boxes(page).press("Enter");
        const transcript = page.getByRole("region", { name: "Transcript" });
        await expect(transcript).toContainText("Steady line 0", { timeout: 90_000 });
        const running = chats(page).getByRole("button", { name: /^Seeded chat 1/ });
        await expect(running).toHaveAccessibleName(/running/);

        // The list orders chats by their last message. Chat 1's is the one it is answering, and its reply streams on;
        // chat 2 gets a message and its whole reply meanwhile, so its last message is the newer one.
        await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
        const box = boxes(page);
        await expect(box).toBeFocused();
        await expect(box).toHaveAttribute("placeholder", /^Message /, { timeout: 120_000 });
        await box.fill("a quick one");
        await box.press("Enter");
        await expect(page.getByRole("region", { name: "Transcript" })).toContainText("pong", {
          timeout: 60_000,
        });
        const idle = chats(page).getByRole("button", { name: /^Seeded chat 2/ });
        await expect(idle).not.toHaveAccessibleName(/running/, { timeout: 30_000 });
        await expect(running).toHaveAccessibleName(/running/);

        const list = chats(page).getByRole("region", { name: "Chats" }).getByRole("listitem");
        await expect(list.first()).toContainText("Seeded chat 1");
        await expect(list.nth(1)).toContainText("Seeded chat 2");
        // The list is read again after each write; the running chat is still first.
        await page.waitForTimeout(1_500);
        await expect(list.first()).toContainText("Seeded chat 1");

        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a new chat keeps its row while its first reply runs: the row opens it, and stays when the reply is done",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await newChat(page);
        await boxes(page).fill("long first reply stream_steady");
        await boxes(page).press("Enter");
        const transcript = page.getByRole("region", { name: "Transcript" });
        await expect(transcript).toContainText("Steady line 0", { timeout: 90_000 });
        // Its window closes and the reply runs on; the chat's row is in the list, running. (omp before 19.4.9 wrote
        // the chat's file only once this reply was done, and the row had no menu until then; 19.4.9 writes it as the
        // message goes, so the menu is there at once: checked on the test server, 2026-12-11.)
        await boxes(page).press("Control+Shift+W");
        const row = chats(page).getByRole("button", { name: /^long first reply stream_steady/ });
        await expect(row).toHaveAccessibleName("long first reply stream_steady, running", {
          timeout: 10_000,
        });
        const item = chats(page)
          .getByRole("listitem")
          .filter({ hasText: "long first reply stream_steady" });

        await row.click();
        await expect(transcript).toContainText("long first reply stream_steady");
        await expect(transcript).toContainText(/Steady line [1-9]/, { timeout: 30_000 });
        // The reply ends: the same row stays, now open in a window, with its menu.
        await expect(row).toHaveAccessibleName("long first reply stream_steady, open in a window", {
          timeout: 120_000,
        });
        await expect(item.getByRole("button", { name: "More" })).toHaveCount(1);

        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest("resize, equalize and swap the focused pane with kitty's keys", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await newChat(page);
    await boxes(page).first().fill("in the first pane");
    await page.keyboard.press("Control+Shift+O");
    // The split is a blank window with the caret on its New chat.
    await page.keyboard.press("Enter");
    await expect(boxes(page)).toHaveCount(2, { timeout: 60_000 });
    await expect(boxes(page).nth(1)).toBeFocused();
    const width = async (index: number) => (await boxes(page).nth(index).boundingBox())?.width ?? 0;

    const before = await width(1);
    await page.keyboard.press("Meta+Control+Shift+ArrowRight");
    await expect.poll(() => width(1)).toBeGreaterThan(before + 30);

    await page.keyboard.press("Meta+Control+Equal");
    await expect.poll(async () => Math.abs((await width(0)) - (await width(1)))).toBeLessThan(3);

    const first = await boxes(page).first().inputValue();
    expect(first).toBe("in the first pane");
    const box = page.getByRole("textbox", { name: "Message" });
    const xBefore = (await box.nth(0).boundingBox())?.x ?? 0;
    await page.keyboard.press("Control+Shift+F8");
    // The first pane's chat, with its typed text, is now on the right.
    await expect
      .poll(async () => {
        for (let index = 0; index < 2; index += 1)
          if ((await box.nth(index).inputValue()) === "in the first pane")
            return ((await box.nth(index).boundingBox())?.x ?? 0) > xBefore + 100;
        return false;
      })
      .toBe(true);

    expect(realApp.problems).toEqual([]);
  });
});

/** omp names a chat, as it does on its terminal (#2798): the list shows that name in place of the first message. */
realTest.describe("new UI chat list: the chat's title from omp", () => {
  realTest.setTimeout(240_000);
  realTest.use({ serverEnv: { PI_NO_TITLE: "" } });

  realTest(
    "a new chat takes the title omp names it with, in place of its first message (#2798)",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" }).first();
      await expect(box).toHaveAttribute("placeholder", /^Message /, { timeout: 120_000 });
      // A task: omp leaves a greeting or an acknowledgement unnamed (`isLowSignalTitleInput`).
      await box.fill("rename the export button in the toolbar");
      await box.press("Enter");
      const chats = page.getByRole("navigation", { name: "Chats" });
      await expect(chats.getByRole("button", { name: /Fake chat title marker/ })).toBeVisible({
        timeout: 90_000,
      });
      await expect(chats.getByRole("button", { name: /^rename the export/ })).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the workspace follows its chat as omp names it, as the chat's window does, not its first message (#2829)",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" }).first();
      await expect(box).toHaveAttribute("placeholder", /^Message /, { timeout: 120_000 });
      await box.fill("rename the export button in the toolbar");
      await box.press("Enter");
      const workspace = page
        .getByRole("tablist", { name: "Workspaces" })
        .getByRole("tab", { selected: true });
      await expect(workspace).toHaveText(/Fake chat title marker/, { timeout: 90_000 });
      expect(realApp.problems).toEqual([]);
    },
  );
});

/** An old chat, from before omp named the app's chats, is named from its conversation once it opens (#2798). */
realTest.describe("new UI chat list: an old chat's title from omp", () => {
  realTest.setTimeout(240_000);
  realTest.use({ serverEnv: { PI_NO_TITLE: "" }, seedSessions: 1 });

  realTest(
    "an old chat with no title takes one from its conversation once it opens (#2798)",
    async ({ realApp }) => {
      // omp names it with its title model (the `tiny` role, as `/rename` does): here the fake model.
      await appendFile(
        join(realApp.agentDir, "config.yml"),
        "\nmodelRoles:\n  tiny: fake/fake-model\n",
      );
      const page = await realApp.open({ path: "/" });
      const chats = page.getByRole("navigation", { name: "Chats" });
      const old = chats.getByRole("button", { name: /^Seeded chat 1/ });
      await expect(old).toBeVisible({ timeout: 120_000 });
      await old.click();
      await expect(chats.getByRole("button", { name: /Fake old chat title/ })).toBeVisible({
        timeout: 90_000,
      });
      await expect(old).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );
});

/** The chat list resizes and hides on a desktop (#2805), and keeps both in this browser. */
realTest.describe("new UI chat list: resize and hide", () => {
  realTest.setTimeout(240_000);

  realTest(
    "the list's edge resizes it and the width stays after a reload; its button, Show and Ctrl+B hide and show it (#2805)",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const list = page.getByRole("navigation", { name: "Chats" });
      const edge = list.getByRole("separator", { name: "Resize the chat list" });
      await expect(edge).toBeVisible({ timeout: 120_000 });
      const width = async (): Promise<number> => Math.round((await list.boundingBox())?.width ?? 0);
      const before = await width();

      // A drag of the edge, 100 px to the right.
      const box = await edge.boundingBox();
      if (box === null) throw new Error("no edge");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      await expect.poll(width).toBe(before + 100);
      await page.reload();
      await expect(edge).toBeVisible({ timeout: 60_000 });
      await expect.poll(width).toBe(before + 100);

      // Hidden by its button, back by Show before the tabs; Ctrl+B both ways.
      await list.getByRole("button", { name: "Hide the chat list" }).click();
      await expect(list).toBeHidden();
      await page.getByRole("button", { name: "Show the chat list" }).click();
      await expect(list).toBeVisible();
      await page.keyboard.press("Control+b");
      await expect(list).toBeHidden();
      await page.keyboard.press("Control+b");
      await expect(list).toBeVisible();

      // A double click gives the list its own width again.
      await edge.dblclick();
      await expect.poll(width).toBe(before);
      expect(realApp.problems).toEqual([]);
    },
  );
});

/** A side panel in a narrow window: the chat list steps aside so the chat keeps its room (#8). */
realTest.describe("new UI chat list: steps aside for a side panel in a narrow window", () => {
  realTest.setTimeout(240_000);

  realTest(
    "at 680 px a side panel sends the list aside and the chat keeps its room; Show and Ctrl+B bring the list back and close the panel; closing the panel brings it back; at 1280 px it stays (#8)",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 680, height: 600 });
      await startNewChat(page);
      const list = page.getByRole("navigation", { name: "Chats" });
      const panel = page.getByRole("complementary", { name: "Side panel" });
      const questions = page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: "Questions", exact: true });
      const box = page
        .locator("[data-tab]:not([data-hidden])")
        .locator('[data-tour="message-box"]');
      const boxWidth = async (): Promise<number> =>
        Math.round((await box.boundingBox())?.width ?? 0);
      await expect(list).toBeVisible();

      // The panel opens: the list steps aside, and the message box keeps a usable width (66 px beside the list).
      await questions.click();
      await expect(panel).toBeVisible();
      await expect(list).toBeHidden();
      await expect.poll(boxWidth).toBeGreaterThanOrEqual(250);

      // Show before the tabs brings the list back and closes the panel, so the chat keeps its room. Opening the panel
      // sends the list aside again, and Ctrl+B takes turns the same way.
      await page.getByRole("button", { name: "Show the chat list" }).click();
      await expect(list).toBeVisible();
      await expect(panel).toBeHidden();
      await expect.poll(boxWidth).toBeGreaterThanOrEqual(250);
      await questions.click();
      await expect(panel).toBeVisible();
      await expect(list).toBeHidden();
      await page.keyboard.press("Control+b");
      await expect(list).toBeVisible();
      await expect(panel).toBeHidden();
      await expect.poll(boxWidth).toBeGreaterThanOrEqual(250);
      await questions.click();
      await expect(panel).toBeVisible();
      await expect(list).toBeHidden();

      // The panel closes: the list is back, and still after a reload, since stepping aside never hid it.
      await questions.click();
      await expect(panel).toBeHidden();
      await expect(list).toBeVisible();
      await page.reload();
      await expect(list).toBeVisible({ timeout: 60_000 });

      // A list hidden on purpose stays hidden beside the panel; Show brings it back and closes the panel the same way.
      await page.keyboard.press("Control+b");
      await expect(list).toBeHidden();
      await questions.click();
      await expect(panel).toBeVisible();
      await page.getByRole("button", { name: "Show the chat list" }).click();
      await expect(list).toBeVisible();
      await expect(panel).toBeHidden();
      await expect.poll(boxWidth).toBeGreaterThanOrEqual(250);

      // A wide window keeps the list beside the panel.
      await page.setViewportSize({ width: 1280, height: 600 });
      await questions.click();
      await expect(panel).toBeVisible();
      await expect(list).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );
});
