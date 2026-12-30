import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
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

/**
 * Brings `target` into view with the wheel, as a reader does. Playwright's own scrolling is a script's: a chat that
 * follows its end takes that back, and the pointer then found nothing to point at (one run in three in WebKit).
 */
async function wheelTo(page: Page, target: Locator): Promise<void> {
  const transcript = page.getByRole("region", { name: "Transcript" });
  const view = await transcript.boundingBox();
  if (view === null) throw new Error("The transcript is not on the page.");
  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
  for (let turn = 0; turn < 60; turn++) {
    const at = await target.boundingBox();
    if (at !== null && at.y >= view.y && at.y + Math.min(at.height, 120) <= view.y + view.height)
      return;
    await page.mouse.wheel(0, at !== null && at.y >= view.y ? 200 : -200);
    await page.waitForTimeout(60);
  }
}

export function defineFigureChecks(engine: "chromium" | "webkit"): void {
  realTest.describe(`new UI figures in ${engine === "webkit" ? "WebKit" : "Chromium"}`, () => {
    realTest(
      "figures stream without their source showing, draw as images, cards and charts, and show finished after a reload",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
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
          await page.evaluate(() => {
            const parts = [...document.querySelectorAll(".tr-mdx > *")];
            // The last one is still open: what it is can change with the next words.
            (window as unknown as { written: Element[] }).written = parts.slice(0, -1);
          });
          await page.waitForTimeout(50);
        }
        expect(samples).toBeGreaterThan(5);
        expect([...seen]).toEqual([]);

        // The reply ends as it stands: its text, its table and its figures are the ones that were written, not made again.
        await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0, {
          timeout: 30_000,
        });
        const stands = await page.evaluate(() =>
          (window as unknown as { written: Element[] }).written.map((part) => part.isConnected),
        );
        expect(stands.length).toBeGreaterThan(2);
        expect(stands).not.toContain(false);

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
        await wheelTo(page, diagram);
        await diagram.hover();
        await diagram.getByRole("button", { name: "Show the source" }).click();
        await expect(diagram.locator(".vf-source code")).toContainText("flowchart TD");

        await page.waitForTimeout(3500);
        await page.screenshot({
          path: join(screenshots, "v2-figures", `${engine}-live.png`),
          fullPage: true,
        });

        // The page goes from dark to light: the diagram in view takes the new colours, as it stands.
        const drawing = diagram.locator("img");
        await wheelTo(page, drawing);
        const dark = (await drawing.getAttribute("src")) ?? "";
        const theme = page.getByRole("group", { name: "Theme" });
        await theme.getByRole("button", { name: "Light" }).click();
        await expect(drawing).not.toHaveAttribute("src", dark, { timeout: 15_000 });
        await page.screenshot({
          path: join(screenshots, "v2-figures", `${engine}-light.png`),
          fullPage: true,
        });
        await theme.getByRole("button", { name: "Dark" }).click();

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

        // Large, a figure whose source is one long line stands whole in its dialog, which does not go sideways.
        const small = again.getByRole("button", { name: "Open Two boxes" });
        await wheelTo(page, small);
        await small.click();
        const large = page.getByRole("dialog", { name: "Two boxes" });
        await expect(large.locator("img")).toBeVisible();
        expect(
          await large.evaluate((element) => element.scrollWidth - element.clientWidth),
        ).toBeLessThanOrEqual(0);
        expect(realApp.problems).toEqual([]);
      },
    );
  });
}
