import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * omp's Ctrl+P and Shift+Ctrl+P in the new UI (`apps/ui`) on real omp: the chat switches to the next or previous role's
 * model in omp's order, a role without a model is skipped, the roles show for a moment above the box, and the model
 * chip names the role.
 */
realTest.describe("new UI role models", () => {
  realTest.setTimeout(240_000);

  const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
  const chip = (page: Page) => page.getByRole("button", { name: /^Model: / });
  const track = (page: Page) => page.getByRole("status", { name: "Roles" });

  async function newChat(page: Page): Promise<void> {
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("placeholder", "Message omp", { timeout: 120_000 });
  }

  realTest(
    "Ctrl+P walks the roles in omp's order and back, skipping a role without a model",
    async ({ realApp }) => {
      // omp reads its settings when a chat's omp starts, so the roles go in before the first chat.
      await appendFile(
        join(realApp.agentDir, "config.yml"),
        [
          "",
          "modelRoles:",
          "  smol: fake/claude-3-haiku-20240307",
          "  slow: fake/claude-fable-5",
          "  plan: fake/no-such-model",
          "cycleOrder: [smol, default, plan, slow]",
          "",
        ].join("\n"),
      );
      const page = await realApp.open({ path: "/" });
      await newChat(page);
      await expect(chip(page)).toHaveAccessibleName("Model: Fake Model");
      await box(page).fill("half a thought");

      // Every name the chip takes from the key on: it goes from the old role's model to the new one's in one step,
      // never the new role with the old model (#2763).
      await chip(page).evaluate((element) => {
        const names: string[] = [];
        const record = () => {
          const name = element.getAttribute("aria-label") ?? "";
          if (names.at(-1) !== name) names.push(name);
        };
        record();
        new MutationObserver(record).observe(element, { attributes: true, subtree: true });
        (window as unknown as { chipNames: string[] }).chipNames = names;
      });
      await box(page).press("Control+p");
      await expect(chip(page)).toHaveAccessibleName("Model: Claude Fable 5 (slow)");
      await expect(chip(page)).toHaveText(/slow · Claude Fable 5/);
      await page.waitForTimeout(1_500);
      expect(
        await page.evaluate(() => (window as unknown as { chipNames: string[] }).chipNames),
      ).toEqual(["Model: Fake Model", "Model: Claude Fable 5 (slow)"]);
      // The roles in omp's order, the one switched to marked; the one without a model is shown, as omp shows it.
      await expect(track(page).getByRole("listitem")).toHaveText([
        "smol",
        "default",
        "plan",
        "slow",
      ]);
      await expect(track(page).locator("[aria-current='true']")).toHaveText("slow");
      await expect(track(page)).toBeHidden({ timeout: 5_000 });

      // After the last role comes the first, and Shift+Ctrl+P goes back.
      await box(page).press("Control+p");
      await expect(chip(page)).toHaveAccessibleName("Model: Claude Haiku 3 (smol)");
      await box(page).press("Control+Shift+p");
      await expect(chip(page)).toHaveAccessibleName("Model: Claude Fable 5 (slow)");
      await box(page).press("Control+Shift+p");
      await expect(chip(page)).toHaveAccessibleName("Model: Fake Model");
      // The keys belong to the pane: the text typed stays.
      await expect(box(page)).toHaveValue("half a thought");

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "with one role, Ctrl+P says so in a toast above the box that passes, and keeps the model",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await newChat(page);
      await box(page).press("Control+p");
      // omp's status line, as Tern draws it: a toast for a moment, not a row in the chat.
      const toast = page.getByRole("status").filter({ hasText: "Only one role model available" });
      await expect(toast).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByRole("region", { name: "Transcript" }).getByText("Only one role model available"),
      ).toHaveCount(0);
      await expect(chip(page)).toHaveAccessibleName("Model: Fake Model");
      await expect(track(page)).toHaveCount(0);
      // Tern's 5.2 s for a note that is not a success, then a 260 ms fade.
      await expect(toast).toHaveCount(0, { timeout: 10_000 });

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "in a split, the pane chosen by a click on its transcript or its title bar takes Ctrl+P and Shift+Tab (#2761)",
    async ({ realApp }) => {
      await appendFile(
        join(realApp.agentDir, "config.yml"),
        [
          "",
          "modelRoles:",
          "  smol: fake/claude-3-haiku-20240307",
          "  slow: fake/claude-fable-5",
          "",
        ].join("\n"),
      );
      const page = await realApp.open({ path: "/" });
      await newChat(page);
      await box(page).press("Control+Shift+o");
      // The split is a blank window: its New chat starts the second chat.
      await startNewChat(page);
      const panes = page.locator("[data-chat-pane]");
      await expect(panes).toHaveCount(2);
      const [left, right] = [panes.nth(0), panes.nth(1)];
      const chipIn = (pane: typeof left) => pane.getByRole("button", { name: /^Model: / });
      const thinkingIn = (pane: typeof left) => pane.getByRole("button", { name: /^Thinking: / });
      await expect(right.getByRole("textbox", { name: "Message" })).toHaveAttribute(
        "placeholder",
        "Message omp",
        { timeout: 120_000 },
      );

      // The left pane, chosen by a click on its transcript: Ctrl+P switches its model, not the other pane's.
      await left.getByRole("region", { name: "Transcript" }).click();
      await page.keyboard.press("Control+p");
      await expect(chipIn(left)).toHaveAccessibleName("Model: Claude Fable 5 (slow)");
      await expect(chipIn(right)).toHaveAccessibleName("Model: Fake Model");

      // The right pane, chosen by a click on its title bar: Shift+Tab steps its thinking level.
      const before = (await thinkingIn(right).getAttribute("aria-label")) ?? "";
      await page.locator(".dv-default-tab").nth(1).click();
      await page.keyboard.press("Shift+Tab");
      await expect(thinkingIn(right)).not.toHaveAccessibleName(before);
      await expect(chipIn(left)).toHaveAccessibleName("Model: Claude Fable 5 (slow)");

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the chat's model stands first in the menu, and a model with several roles keeps its whole name",
    async ({ realApp }) => {
      // Its roles and id took the room of the name: the model in use read "Claude …" (the owner, 2026-12-22).
      await appendFile(
        join(realApp.agentDir, "config.yml"),
        [
          "",
          "modelRoles:",
          "  default: fake/claude-fable-5",
          "  smol: fake/claude-fable-5",
          "  slow: fake/claude-fable-5",
          "",
        ].join("\n"),
      );
      const page = await realApp.open({ path: "/" });
      await newChat(page);
      const inUse = /^Model: ([^(]+?)(?: \(|$)/.exec(
        (await chip(page).getAttribute("aria-label")) ?? "",
      )?.[1];
      await chip(page).click();
      await expect(
        page.getByRole("group", { name: "In use", exact: true }).getByRole("option"),
      ).toHaveText([inUse ?? "the chip names no model"], { timeout: 30_000 });
      const fable = page
        .getByRole("group", { name: "fake", exact: true })
        .getByRole("option", { name: /^Claude Fable 5\b/ });
      await fable.scrollIntoViewIfNeeded();
      await expect(fable).toHaveText(/^Claude Fable 5\s*(default|smol|slow)/);
      const name = fable.getByText("Claude Fable 5", { exact: true });
      expect(await name.evaluate((each) => each.scrollWidth - each.clientWidth)).toBe(0);
    },
  );

  realTest(
    "the model menu lists the roles Ctrl+P switches between, a pick uses the role's model and level, a role's model is tagged, and Roles and models… opens omp's panel at the chat's role (#2838)",
    async ({ realApp }) => {
      // omp's own order for Ctrl+P (smol, default, slow), each role on a model of its own.
      await appendFile(
        join(realApp.agentDir, "config.yml"),
        [
          "",
          "modelRoles:",
          "  default: fake/fake-model",
          "  smol: fake/claude-3-haiku-20240307",
          "  slow: fake/claude-fable-5:low",
          "",
        ].join("\n"),
      );
      const page = await realApp.open({ path: "/" });
      await newChat(page);
      const thinking = page.getByRole("button", { name: /^Thinking: / });
      await expect(chip(page)).toHaveAccessibleName("Model: Fake Model");
      // A new chat starts at high: the role's own level is another.
      await expect(thinking).toHaveAccessibleName("Thinking: high");

      // The roles in Ctrl+P's order, each with its model and the level it names.
      await chip(page).click();
      const roles = page.getByRole("group", { name: "Roles", exact: true });
      await expect(roles.getByRole("option")).toHaveText(
        [/^smol\s*Claude Haiku 3$/, /^default\s*Fake Model$/, /^slow\s*Claude Fable 5\s*low$/],
        { timeout: 30_000 },
      );
      const slow = roles.getByRole("option", { name: /^slow/ });
      // Below, a role's model carries the role's name; the search finds a model further down the list.
      const search = page.getByPlaceholder("Find a model");
      const fake = page.getByRole("group", { name: "fake", exact: true });
      await search.fill("fable 5");
      await expect(fake.getByRole("option", { name: /^Claude Fable 5\b/ })).toHaveText(
        /^Claude Fable 5\s*slow\s*claude-fable-5$/,
      );
      await search.fill("fake model");
      await expect(fake.getByRole("option", { name: /^Fake Model\b/ })).toHaveText(
        /^Fake Model\s*default\s*fake-model$/,
      );
      await search.fill("");

      // A pick switches the chat to the role's model at the role's level, and the chip names the role.
      await slow.click();
      await expect(chip(page)).toHaveAccessibleName("Model: Claude Fable 5 (slow)");
      await expect(thinking).toHaveAccessibleName("Thinking: low");
      await chip(page).click();
      await expect(slow).toHaveAttribute("data-checked", "true");

      // Roles and models…, at the menu's foot, opens omp's panel at the chat's role.
      await page.getByRole("button", { name: "Roles and models…" }).click();
      const panel = page.getByRole("dialog", { name: "Models" });
      await expect(panel).toBeVisible();
      await expect(page.getByPlaceholder("Find a model")).toBeHidden();
      await expect(panel.locator('[data-role="slow"]')).toHaveAttribute("aria-selected", "true");

      // Settings → Model has it too: Settings closes, and the panel opens at the chat's role.
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const settings = page.getByRole("dialog", { name: "Settings" });
      await settings.getByRole("button", { name: /^Model(,|$)/ }).click();
      await settings.getByRole("button", { name: "Roles and models…" }).click();
      await expect(settings).toBeHidden();
      await expect(panel).toBeVisible();
      await expect(panel.locator('[data-role="slow"]')).toHaveAttribute("aria-selected", "true");

      expect(realApp.problems).toEqual([]);
    },
  );
});
