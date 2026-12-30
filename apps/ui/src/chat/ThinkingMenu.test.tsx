// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import type { ChatController } from "./controller";
import { ThinkingMenu } from "./ThinkingMenu";

it("choosing what is chosen already closes the menu, as any other choice does", async () => {
  vi.stubGlobal("matchMedia", () => new EventTarget());
  const controller = {
    store: { getSnapshot: () => ({ model: null }) },
    thinkingLevels: () => Promise.resolve(["low", "high"]),
  } as unknown as ChatController;
  const { page, now, draw } = await testPage(
    <ThinkingMenu controller={controller} level="low" disabled={false} onError={() => undefined} />,
  );
  await now(() => page.querySelector("button")?.click());
  const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
  const item = items().find((each) => each.textContent === "low");
  expect(item?.getAttribute("aria-checked")).toBe("true");
  await now(() => item?.click());
  expect(items().filter((each) => each.closest("[data-closed]") === null)).toEqual([]);
  await draw(null);
});
