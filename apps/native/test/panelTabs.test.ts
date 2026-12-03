import { describe, expect, test } from "bun:test";
import { moveTab, neighbour, normalizeOrder, PANEL_TABS } from "../src/panelTabs";

const all = PANEL_TABS.map((tab) => tab.id);

describe("the right panel's tab order", () => {
  test("a kept order keeps its own modules first, drops unknown and repeated ones, and adds new ones last", () => {
    const order = normalizeOrder(["files", "gone-module", "files", "workbench", 7]);
    expect(order.slice(0, 2)).toEqual(["files", "workbench"]);
    expect([...order].sort()).toEqual([...all].sort());
    expect(normalizeOrder(null)).toEqual(all);
  });

  test("moving a module puts it at the slot it was dropped on, clamped to the bar's ends", () => {
    expect(moveTab(all, "files", 0).slice(0, 2)).toEqual(["files", "progress"]);
    expect(moveTab(all, "progress", 99).at(-1)).toBe("progress");
    expect(moveTab(all, "progress", -3)).toEqual(all);
  });

  test("a swipe on the bar goes to the module beside, and nowhere past either end", () => {
    const order = normalizeOrder(["workbench", "files", "progress"]);
    expect(neighbour(order, "files", 1)).toBe("progress");
    expect(neighbour(order, "files", -1)).toBe("workbench");
    expect(neighbour(order, "workbench", -1)).toBeNull();
    expect(neighbour(order, order.at(-1) ?? "access", 1)).toBeNull();
  });
});
