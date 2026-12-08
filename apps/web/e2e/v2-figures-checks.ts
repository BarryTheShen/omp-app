import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";

/**
 * The figures a reply writes, as the new UI draws them (`apps/ui/src/visuals`), from the fake model's `stream_figures`
 * reply: while it streams no figure's source shows in the transcript at any moment; once it is done the Mermaid
 * diagram and the SVG are images, the table has its chart, the card answers its slider, and the card whose program never
 * ends says it could not be drawn. Drawn again after a reload, nothing builds up (live only). In Chromium and WebKit,
 * each from its own spec file.
 */

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
/** The fake model's `stream_figures` reply (packages/server/test/fake-provider/fake-openai-server.ts) ends with it. */
const LAST_LINE = "That is every figure.";
/** Words of the figures' sources: none may show in the transcript's text. */
const SOURCE_MARKERS = ["flowchart TD", "-->", "<svg", "useState", "<Card", "<Slider", "```"];

const transcriptText = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".tr-body")]
      .map((body) => (body as HTMLElement).innerText)
      .join("\n"),
  );

export function defineFigureChecks(engine: "chromium" | "webkit"): void {
  realTest.describe(`new UI figures in ${engine === "webkit" ? "WebKit" : "Chromium"}`, () => {
    realTest(
      "figures stream without their source showing, draw as images, cards and charts, and show finished after a reload",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("placeholder", "Message omp", { timeout: 120_000 });
        await box(page).fill("stream_figures");
        await box(page).press("Enter");

        // Every 50 ms until the reply ends: no figure's source in the transcript's text.
        const seen = new Set<string>();
        const started = Date.now();
        let samples = 0;
        while (Date.now() - started < 60_000) {
          const text = await transcriptText(page);
          samples += 1;
          for (const marker of SOURCE_MARKERS) if (text.includes(marker)) seen.add(marker);
          if (text.includes(LAST_LINE)) break;
          await page.waitForTimeout(50);
        }
        expect(samples).toBeGreaterThan(5);
        expect([...seen]).toEqual([]);

        const reply = page.locator(".tr-mdx").filter({ hasText: LAST_LINE });
        await expect(reply.locator("figure.vf")).toHaveCount(4);
        await expect(reply.locator("figure.vf img")).toHaveCount(2, { timeout: 30_000 });
        for (const image of await reply.locator("figure.vf img").all()) {
          await expect
            .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
            .toBeGreaterThan(0);
          const { width, height } = await image.evaluate((element) =>
            element.getBoundingClientRect(),
          );
          expect(width).toBeGreaterThan(50);
          expect(height).toBeGreaterThan(30);
        }
        await expect(reply.locator(".tr-chart svg .vc-bar")).toHaveCount(3);
        await expect(reply.locator(".vu-card").filter({ hasText: "Cost calculator" })).toBeVisible({
          timeout: 20_000,
        });
        await expect(reply.getByText("This interface could not be drawn.")).toBeVisible({
          timeout: 20_000,
        });
        expect([...seen]).toEqual([]);
        expect(await transcriptText(page)).not.toContain("useState");

        // The card's program answers the reader: the slider changes what the card shows.
        const card = reply.locator(".vu-card").filter({ hasText: "Cost calculator" });
        await expect(card.locator(".vu-stat-value")).toHaveText("$160");
        await card.locator('input[type="range"]').fill("9");
        await expect(card.locator(".vu-stat-value")).toHaveText("$360");

        // The source is a click away, behind </>.
        const diagram = reply.locator('figure.vf[data-kind="mermaid"]');
        await diagram.hover();
        await diagram.getByRole("button", { name: "Show the source" }).click();
        await expect(diagram.locator(".vf-source code")).toContainText("flowchart TD");

        await page.waitForTimeout(3500);
        await page.screenshot({
          path: join(screenshots, "v2-figures", `${engine}-live.png`),
          fullPage: true,
        });

        // Drawn again from the chat's history: everything shows finished, nothing builds up.
        await page.reload();
        const again = page.locator(".tr-mdx").filter({ hasText: LAST_LINE });
        await expect(again.locator("figure.vf img")).toHaveCount(2, { timeout: 60_000 });
        await expect(again.locator(".vu-card").filter({ hasText: "Cost calculator" })).toBeVisible({
          timeout: 20_000,
        });
        await expect(again.locator(".vu-live")).toHaveCount(0);
        await expect(again.locator(".vc-live")).toHaveCount(0);
        const staged = await again
          .locator("figure.vf img")
          .evaluateAll(
            (images) =>
              images.filter((image) =>
                decodeURIComponent((image as HTMLImageElement).src).includes("data-vs="),
              ).length,
          );
        expect(staged).toBe(0);
        await page.screenshot({
          path: join(screenshots, "v2-figures", `${engine}-reloaded.png`),
          fullPage: true,
        });
        expect(realApp.problems).toEqual([]);
      },
    );
  });
}
