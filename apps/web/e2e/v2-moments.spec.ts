import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page, WebSocketRoute } from "@playwright/test";
import { expect, type RealApp, realTest, startNewChat } from "./real-omp";

/**
 * A wait a person could notice reaches the server with what the page did around it, and is told as whose it was: the
 * answer held back on the app's own link while a ping beside it comes straight back is what the app asks of the link; the
 * same wait with a slow ping is the network's. The server keeps each a line in `moments/`, beside its log.
 */

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const chip = (page: Page) => page.getByRole("button", { name: /^Model: / });

interface Moment {
  readonly ev: string;
  readonly name?: string;
  readonly ms: number;
  readonly app?: string;
  readonly noticed?: boolean;
  readonly blame?: string;
  readonly why?: string;
  readonly steps?: readonly { readonly what: string; readonly at: number }[];
}

/** The lines the server kept so far. */
function kept(app: RealApp): Moment[] {
  const dir = join(dirname(app.appDataDir), "logs", "moments");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((name) => readFileSync(join(dir, name), "utf8").split("\n"))
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Moment);
}

/** How long the answer the menu waits for is held back. */
const HELD_MS = 2_500;

/** Opens the model menu of a new chat with its answer held back, and leaves the page's front so its report goes at once. */
async function waitForModels(app: RealApp, pingMs: number): Promise<void> {
  const page = await app.open({
    path: "/",
    beforeLoad: async (opened) => {
      await opened.route("**/ping", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, pingMs));
        await route.continue().catch(() => undefined);
      });
      await opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
        const server = socket.connectToServer();
        socket.onMessage((message) => {
          const held = typeof message === "string" && message.includes('"get_model_menu"');
          if (held) setTimeout(() => server.send(message), HELD_MS);
          else server.send(message);
        });
      });
    },
  });
  await startNewChat(page);
  await expect(box(page)).toHaveAttribute("placeholder", "Message omp", { timeout: 120_000 });
  await chip(page).click();
  await expect(page.getByText("Loading models…")).toBeVisible();
  // The model in use is a row before the list is there: what ends the wait is the list.
  await expect(page.getByText("Loading models…")).toHaveCount(0, { timeout: 30_000 });
  // What is kept goes as the page leaves the front.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

realTest.describe("slow moments and whose they were", () => {
  realTest.setTimeout(240_000);

  for (const [name, pingMs, blame, why] of [
    ["a quick ping: what the app asks of the link", 0, "design", /while a ping beside it took/],
    ["a slow ping: the network", 6_000, "network", /ping beside it took \d/],
  ] as const) {
    realTest(`an answer held back is told with ${name}`, async ({ realApp }) => {
      await waitForModels(realApp, pingMs);
      const told = (): Moment | undefined =>
        kept(realApp).find((line) => line.ev === "moment" && line.name === "models: list");
      await expect.poll(told, { timeout: 30_000 }).toBeDefined();
      const moment = told();
      // Compared whole, so a wrong verdict shows the recording it was made from.
      expect(moment).toMatchObject({
        blame,
        why: expect.stringMatching(why),
        noticed: true,
        steps: expect.anything(),
      });
      expect(moment?.why).toContain("get_model_menu");
      expect(moment?.ms).toBeGreaterThanOrEqual(HELD_MS - 300);
      // The page's build is named, so a page kept open since an older one reads as such.
      expect(moment?.app).toMatch(/\.js$/);
      // The recording holds the answer that ended the wait.
      expect(moment?.steps?.some((step) => step.what.includes("get_model_menu"))).toBe(true);
      expect(kept(realApp).some((line) => line.ev === "use" && line.ms > 0)).toBe(true);
    });
  }
});
