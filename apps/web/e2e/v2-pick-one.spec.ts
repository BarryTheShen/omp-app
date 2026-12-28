import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * An extension asks to pick one of a few (omp's `ctx.ui.select`), on real omp: a click marks an option and sends nothing,
 * Send gives the one marked at last, and so does Enter.
 */
realTest.describe("new UI pick-one prompts", () => {
  realTest.setTimeout(240_000);
  realTest.use({
    // Without it the fake provider's setup turns off omp's own discovery, which loads the agent folder's extensions.
    serverEnv: { FAKE_OPENAI_ENABLE_RULES: "1" },
    seedExtensions: {
      "colours.ts": `export default function colours(pi) {
  const colours = ["Red", { label: "Blue", description: "Like the sky" }, "Red"];
  pi.registerCommand("colour", {
    description: "Asks for a colour",
    handler: async (_args, ctx) => {
      const picked = await ctx.ui.select("Which colour?", colours);
      ctx.ui.setWidget("colour", ["The colour is " + picked]);
    },
  });
}
`,
    },
  });

  const ask = async (page: Page): Promise<void> => {
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("/colour ");
    await box.press("Enter");
  };

  realTest("a click marks, Send or Enter gives, Cancel gives nothing", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "data-live",
      "true",
      { timeout: 120_000 },
    );
    const asked = page.getByRole("dialog", { name: "Which colour?" });
    const said = page.getByRole("region", { name: "From extensions, above the message box" });
    const send = asked.getByRole("button", { name: "Send", exact: true });

    await ask(page);
    await expect(asked).toBeVisible({ timeout: 60_000 });
    await expect(send).toBeDisabled();
    // Two options read alike: each is its own mark.
    const red = asked.getByRole("radio", { name: "Red", exact: true });
    await asked.getByText("Red", { exact: true }).last().click();
    await expect(red.last()).toBeChecked();
    await expect(red.first()).not.toBeChecked();
    await asked.getByText("Like the sky").click();
    await expect(asked.getByRole("radio", { name: "Blue" })).toBeChecked();
    await page.waitForTimeout(700);
    await expect(asked).toBeVisible();
    await expect(said).toHaveCount(0);
    await send.click();
    await expect(asked).toHaveCount(0);
    await expect(said).toHaveText("The colour is Blue", { timeout: 30_000 });

    await ask(page);
    await asked.getByRole("radio", { name: "Red", exact: true }).first().click();
    await page.keyboard.press("Enter");
    await expect(said).toHaveText("The colour is Red", { timeout: 30_000 });

    await ask(page);
    await asked.getByRole("radio", { name: "Blue" }).click();
    await asked.getByRole("button", { name: "Cancel" }).click();
    await expect(said).toHaveText("The colour is undefined", { timeout: 30_000 });
    expect(realApp.problems).toEqual([]);
  });
});
