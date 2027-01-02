import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { brand } from "@omp-app/contracts/brand";
import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * Notifications through Bark on real omp and the fake model, with a stand-in Bark server: Settings → App →
 * Notifications → Bark is set with a server and a device key, Send a test reaches it, and a reply that ends while no
 * page shows its chat goes to it as "Complete" with the link that opens the chat in the omp iPhone app; Remove stops it.
 */

interface Pushed {
  readonly path: string;
  readonly fields: Record<string, string>;
}

async function standIn(): Promise<{
  readonly address: string;
  readonly server: Server;
  readonly pushed: Pushed[];
}> {
  const pushed: Pushed[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      pushed.push({
        path: request.url ?? "",
        fields: Object.fromEntries(new URLSearchParams(body)),
      });
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ code: 200, message: "success" }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    server,
    pushed,
  };
}

const bark = (page: Page) =>
  page
    .getByRole("dialog", { name: "Settings" })
    .getByRole("region", { name: "App settings" })
    .getByRole("group", { name: "Bark" });
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });

realTest.describe("new UI notifications through Bark", () => {
  realTest.setTimeout(300_000);

  realTest(
    "Bark is set in Settings, a test reaches it, a reply that ends with no page on its chat is pushed there; Remove stops it",
    async ({ realApp }) => {
      const service = await standIn();
      try {
        const page = await realApp.open({ path: "/" });
        await page.getByRole("button", { name: "Settings", exact: true }).first().click();
        await expect(bark(page)).toBeVisible({ timeout: 120_000 });
        await bark(page).getByLabel("Bark server").fill(service.address);
        await bark(page).getByLabel("Device key").fill("AbCdEfGh12");
        await bark(page).getByRole("button", { name: "Save" }).click();
        await expect(bark(page)).toContainText(
          `Notifications are also sent to ${service.address}.`,
        );
        // The key went to the server and is not shown again.
        await expect(bark(page).getByLabel("Device key")).toHaveCount(0);
        await bark(page).getByRole("button", { name: "Send test" }).click();
        await expect(bark(page).getByRole("status")).toContainText("Sent to 1 place");
        expect(service.pushed.at(-1)).toMatchObject({
          path: "/AbCdEfGh12",
          fields: { title: brand.name, group: brand.short, level: "active" },
        });
        await bark(page).screenshot({ path: realTest.info().outputPath("bark-set.png") });
        await page.keyboard.press("Escape");

        // A reply that ends while no page shows its chat.
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box(page).fill("stream_steady bark test");
        await box(page).press("Enter");
        await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 60_000 });
        const before = service.pushed.length;
        await page.close();
        await expect(async () => {
          const done = service.pushed
            .slice(before)
            .find((each) => each.fields.body === "Completed");
          expect(done?.fields.url).toMatch(/^ompapp-native:\/\/chat\/[^/]+$/);
          expect(done?.fields.id).toMatch(/^omp-chat-/);
        }).toPass({ timeout: 180_000 });

        const again = await realApp.open({ path: "/" });
        await again.getByRole("button", { name: "Settings", exact: true }).first().click();
        await bark(again).getByRole("button", { name: "Remove" }).click();
        await expect(bark(again).getByLabel("Bark server")).toBeVisible();
        expect(realApp.problems).toEqual([]);
      } finally {
        service.server.close();
      }
    },
  );
});
