// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import type { ChatController } from "./controller";
import { NewChatChoices } from "./NewChatChoices";
import { ThinkingMenu } from "./ThinkingMenu";

it("a model's levels in another program's chat are not shown in omp's", async () => {
  vi.stubGlobal("matchMedia", () => new EventTarget());
  const model = { provider: "anthropic", id: "claude", name: "Claude" };
  /** Opens the menu of a chat whose levels come, or are still on their way. */
  const shown = async (harness: string | undefined, levels: string[] | null): Promise<string> => {
    const controller = {
      harness,
      store: { getSnapshot: () => ({ model }) },
      thinkingLevels: () =>
        levels === null ? new Promise(() => undefined) : Promise.resolve(levels),
    } as unknown as ChatController;
    const { page, now, draw } = await testPage(
      <ThinkingMenu
        controller={controller}
        level="low"
        disabled={false}
        onError={() => undefined}
      />,
    );
    await now(() => page.querySelector("button")?.click());
    const words = document.body.textContent ?? "";
    await draw(null);
    return words;
  };
  expect(await shown("pi", ["minimal", "xhigh"])).toContain("minimal");
  expect(await shown("pi", null)).toContain("minimal");
  expect(await shown(undefined, null)).not.toContain("minimal");
});

it("choosing what is chosen already closes the menu, as any other choice does", async () => {
  vi.stubGlobal("matchMedia", () => new EventTarget());
  const programs = [
    { id: "omp", name: "omp", version: null, methods: [], newChats: true },
    { id: "pi", name: "pi", version: null, methods: [], newChats: true },
  ];
  const controller = {
    harness: "omp",
    client: {
      harnesses: programs,
      onConnectionState: () => () => undefined,
      onOutage: () => () => undefined,
      port: () => ({ read: () => Promise.resolve({ harness: "omp" }) }),
      subscribe: () => new Promise(() => undefined),
    },
    store: { getSnapshot: () => ({ model: null }) },
    thinkingLevels: () => Promise.resolve(["low", "high"]),
  } as unknown as ChatController;
  for (const [menu, chosen] of [
    [
      <ThinkingMenu
        key="level"
        controller={controller}
        level="low"
        disabled={false}
        onError={() => undefined}
      />,
      "low",
    ],
    [
      <NewChatChoices key="program" controller={controller} phone={false} kind={false} program />,
      "omp",
    ],
  ] as const) {
    const { page, now, draw } = await testPage(menu);
    await now(() => page.querySelector("button")?.click());
    const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
    const item = items().find((each) => each.textContent === chosen);
    expect(item?.getAttribute("aria-checked")).toBe("true");
    await now(() => item?.click());
    expect(items().filter((each) => each.closest("[data-closed]") === null)).toEqual([]);
    await draw(null);
  }
});
