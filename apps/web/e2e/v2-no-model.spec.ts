import { expect, realTest, startNewChat } from "./real-omp";

/**
 * A first-run person in the new UI (`apps/ui`): omp has no model and no key. A new chat still opens, as omp's own
 * terminal does, because signing in runs inside a chat; it says that no model is set up and leads to Settings → Providers →
 * Sign-in, which lists the providers to sign in to. Nothing sends the person to a terminal.
 */
realTest.use({ noModel: true });

realTest(
  "a new chat with no model opens, says how to set one up in the app, and sign-in works from Settings",
  async ({ realApp }) => {
    realTest.setTimeout(180_000);
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await expect(box).toHaveAttribute("data-live", "true", { timeout: 90_000 });
    const hint = page.getByRole("alert").filter({ hasText: "No model is set up yet" });
    await expect(hint).toBeVisible({ timeout: 60_000 });
    await box.fill("hello");
    await box.press("Enter");
    await expect(page.getByText(/omp-app tui/)).toHaveCount(0);
    // The message is not lost: it is back in the box, to send once a model is set up.
    await expect(box).toHaveValue("hello");
    await expect(hint).toHaveCount(1);

    await hint.getByRole("button", { name: "Sign in" }).click();
    const signIn = page.getByRole("region", { name: "Sign-in", exact: true });
    await expect(signIn).toBeInViewport({ timeout: 30_000 });
    await expect(signIn.getByRole("combobox", { name: "Provider to sign in to" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/The providers could not be listed/)).toHaveCount(0);
    expect(realApp.problems).toEqual([]);
  },
);
