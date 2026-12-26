import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { expect, realTest } from "./real-omp";

/**
 * What a chat shows is written by a model, and by whatever the model has read: showing it must not ask another address
 * for anything, as that address can carry words out, nor open a program of its making as a page of the app. Diagrams,
 * widgets and cards still draw, and an HTML file opened on purpose still loads what a page loads. In Chromium and WebKit,
 * each from its own spec file.
 */

/** Where the other address listens. The chat names it before the test begins; the worker that seeds it runs the test. */
const PORT = 40_000 + (process.pid % 20_000);
const at = (path: string): string => `http://127.0.0.1:${PORT}/${path}`;

const REPLY = [
  "```mermaid\nflowchart TD\n  A[Start] --> B[End]\n```",
  `\`\`\`mermaid\nflowchart TD\n  A@{ img: "${at("node.png?said=words")}", label: "x", w: 60, h: 60 } --> B\n\`\`\``,
  `\`\`\`mermaid\nstateDiagram-v2\n  classDef far background-image:url(${at("back.png")}),mask-image:url(${at("mask.png")})\n  [*] --> Still\n  class Still far\n\`\`\``,
  `\`\`\`mermaid\n%%{init: {"themeCSS": ".node rect { mask-image: url(${at("theme.png")}); }"}}%%\nflowchart TD\n  C --> D\n\`\`\``,
  '```widget title="Stays"\n<p>Drawn in its frame</p>\n```',
  `\`\`\`widget title="Leaves"\n<p>Leaving</p><script>location.href = ${JSON.stringify(at("left?said=words"))}</script>\n\`\`\``,
  '```ui\n<Card title="A card"><Text>Drawn by its program</Text></Card>\n```',
  "That is all of it.",
].join("\n\n");

/** A page that says it ran where the app's own pages run, as a tool's "picture". */
const PAGE_AS_PICTURE = `<script>document.title = "ran"; new Image().src = ${JSON.stringify(at("ran"))};</script>`;

const message = (role: string, content: readonly unknown[], more: object = {}) => ({
  type: "message",
  message: { role, content, timestamp: 1, ...more },
});

export const OUTSIDE_ENTRIES = {
  entries: [
    message("user", [{ type: "text", text: "Show me things from outside" }]),
    message(
      "assistant",
      [{ type: "toolCall", id: "call_1", name: "show_picture", arguments: {} }],
      {
        stopReason: "toolUse",
      },
    ),
    message(
      "toolResult",
      [
        {
          type: "image",
          mimeType: "text/html",
          data: Buffer.from(PAGE_AS_PICTURE).toString("base64"),
        },
      ],
      { toolCallId: "call_1", toolName: "show_picture", isError: false },
    ),
    message("assistant", [{ type: "text", text: REPLY }], { stopReason: "stop" }),
  ],
};

export function defineOutsideChecks(engine: "chromium" | "webkit"): void {
  realTest.describe(`what a chat shows, in ${engine === "webkit" ? "WebKit" : "Chromium"}`, () => {
    realTest(
      "asks no other address for anything and opens no page of the app's, while figures, cards and widgets draw",
      async ({ realApp }) => {
        realTest.setTimeout(240_000);
        // The browser says in its console what it kept the page from; WebKit that a figure's height came a frame later.
        realApp.allowProblem(
          /Content Security Policy|Content-Security-Policy|Refused to|blocked|ResizeObserver loop/i,
        );
        const asked: string[] = [];
        const outside = createServer((request, response) => {
          asked.push(request.url ?? "");
          response.setHeader("Access-Control-Allow-Origin", "*");
          response.end("x");
        });
        await new Promise<void>((resolve) => outside.listen(PORT, "127.0.0.1", resolve));
        try {
          await writeFile(
            join(realApp.folder, "outside.html"),
            `<!doctype html><title>outside</title><p>A page of its own</p><img src="${at("preview.png")}">`,
          );
          const page = await realApp.open({ path: "/" });
          const opened: string[] = [];
          page.context().on("page", (other) => opened.push(other.url()));
          await page
            .getByRole("navigation", { name: "Chats" })
            .getByRole("button", { name: /^Show me things from outside/ })
            .click({ timeout: 120_000 });
          const transcript = page.getByRole("region", { name: "Transcript" });
          const reply = transcript.locator(".tr-mdx").filter({ hasText: "That is all of it." });
          // The plain diagram, and the two whose styles name an address; the one that names a picture cannot be drawn.
          await expect(reply.locator('figure.vf[data-kind="mermaid"] img')).toHaveCount(3, {
            timeout: 60_000,
          });
          await expect(
            page.frameLocator('iframe[title="Stays"]').getByText("Drawn in its frame"),
          ).toBeVisible({ timeout: 30_000 });
          await expect(
            reply.locator(".vu-card").filter({ hasText: "Drawn by its program" }),
          ).toBeVisible({ timeout: 30_000 });
          await page.waitForTimeout(2_000);
          expect(asked).toEqual([]);

          // A tool's picture shows whole on a click: this one is a page, and shows over the app as a picture that is
          // broken. The transcript keeps to its end until the reader scrolls.
          const card = transcript.getByRole("button", { name: /^show_picture/ });
          // Beside the figures: a wheel over a widget's frame is the frame's.
          await transcript.hover({ position: { x: 8, y: 60 } });
          await expect(async () => {
            await page.mouse.wheel(0, -100_000);
            await expect(card).toBeInViewport({ timeout: 2_000 });
          }).toPass({ timeout: 30_000 });
          await card.click();
          await transcript.getByRole("button", { name: "Open tool result image 1" }).click();
          await expect(page.getByRole("dialog", { name: "Image" })).toBeVisible();
          await page.waitForTimeout(1_000);
          expect(opened).toEqual([]);
          expect(asked).toEqual([]);
          await page.keyboard.press("Escape");

          // An HTML file the person opens is a page as in any browser: what it names it loads.
          await page.getByRole("button", { name: "Files", exact: true }).click();
          await page.getByRole("treeitem", { name: "outside.html" }).click();
          await expect(
            page
              .frameLocator('iframe[title="outside.html, rendered"]')
              .getByText("A page of its own"),
          ).toBeVisible({ timeout: 30_000 });
          await expect.poll(() => asked).toEqual(["/preview.png"]);
        } finally {
          await new Promise<void>((resolve) => {
            outside.close(() => resolve());
            outside.closeAllConnections();
          });
        }
      },
    );
  });
}
