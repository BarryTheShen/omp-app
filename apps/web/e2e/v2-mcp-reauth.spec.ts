import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { startFakeOAuthMcp } from "./fake-oauth-mcp";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * Signing in to an MCP server again from Settings (#2779 D6.2), on real omp, against a fake remote server that signs in
 * through OAuth: without a token its endpoint answers 401 and points at its sign-in metadata. omp registers, the page to
 * open shows in Settings, the address the browser would end on is pasted there (omp waits for it on its own computer,
 * which another device's browser cannot reach), omp trades the code for a token, and the server connects again.
 */

const sheet = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const servers = (page: Page) => sheet(page).getByRole("region", { name: "MCP servers" });

realTest.describe("new UI: signing in to an MCP server again", () => {
  realTest.setTimeout(240_000);

  realTest(
    "Settings → Tools lists the server; Sign in again shows its page here and takes the pasted address, and it connects",
    async ({ realApp }) => {
      const fake = await startFakeOAuthMcp();
      try {
        writeFileSync(
          realApp.mcpConfigPath,
          JSON.stringify({ mcpServers: { "fixture-oauth": { type: "http", url: fake.url } } }),
        );
        const page = await realApp.open({ path: "/" });
        await startNewChat(page);
        await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
          "data-live",
          "true",
          { timeout: 120_000 },
        );

        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await sheet(page)
          .getByRole("navigation", { name: "Settings sections" })
          .getByRole("button", { name: /^Tools/ })
          .click();
        const row = servers(page).getByRole("listitem", { name: "fixture-oauth" });
        await expect(row).toContainText("HTTP · every folder", { timeout: 60_000 });
        await row.getByRole("button", { name: "Sign in again" }).click();

        // The page to open is the server's own sign-in address, for any device's browser.
        const link = servers(page).getByRole("link", { name: "Open the sign-in page" });
        await expect(link).toBeVisible({ timeout: 60_000 });
        const authorize = new URL((await link.getAttribute("href")) ?? "");
        expect(`${authorize.origin}${authorize.pathname}`).toBe(
          fake.url.replace(/\/mcp$/, "/authorize"),
        );

        // The address the browser ends on after signing in: omp's own callback, with the code and the state.
        const ended = new URL(authorize.searchParams.get("redirect_uri") ?? "");
        ended.searchParams.set("code", "fake-code");
        ended.searchParams.set("state", authorize.searchParams.get("state") ?? "");
        await servers(page)
          .getByRole("textbox", { name: "Paste the address of that page here" })
          .fill(ended.toString());
        await servers(page).getByRole("button", { name: "Finish sign-in" }).click();

        await expect(
          servers(page).getByText("Signed in to fixture-oauth again. The server is connected."),
        ).toBeVisible({ timeout: 60_000 });
        expect(fake.tokens).toEqual(["fake-token"]);
        expect(realApp.problems).toEqual([]);
      } finally {
        await fake.close();
      }
    },
  );
});
