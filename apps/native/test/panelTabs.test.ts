import { describe, expect, test } from "bun:test";
import {
  BAR_SLOTS,
  moveTab,
  neighbour,
  normalizeOrder,
  PANEL_TABS,
  placeDropped,
  takeOutOfBar,
} from "../src/panelTabs";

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

  test("a module dropped on a bar slot goes to that place in the bar; on another module, to that one's place", () => {
    // progress, workbench, agents, files | jobs, usage, …
    expect(placeDropped(all, "usage", "slot:1").slice(0, BAR_SLOTS)).toEqual([
      "progress",
      "usage",
      "workbench",
      "agents",
    ]);
    expect(placeDropped(all, "files", "slot:0").slice(0, BAR_SLOTS)).toEqual([
      "files",
      "progress",
      "workbench",
      "agents",
    ]);
    // Onto a module in More: it takes that place, so a bar module dropped there leaves the bar.
    const out = placeDropped(all, "workbench", "tile:usage");
    expect(out.indexOf("workbench")).toBe(all.indexOf("usage"));
    expect(out.slice(0, BAR_SLOTS)).not.toContain("workbench");
    // Onto a module in the bar: it comes in at that place.
    expect(placeDropped(all, "browser", "tile:agents").slice(0, BAR_SLOTS)).toEqual([
      "progress",
      "workbench",
      "browser",
      "agents",
    ]);
  });

  test("a module dropped on itself, outside every target, or on a target that is not one changes nothing", () => {
    expect(placeDropped(all, "files", "tile:files")).toBe(all);
    expect(placeDropped(all, "files", null)).toBe(all);
    expect(placeDropped(all, "files", "slot:9")).toBe(all);
    expect(placeDropped(all, "files", "tile:gone")).toBe(all);
    expect(placeDropped(all, "files", "elsewhere")).toBe(all);
  });

  test("a module dragged off the bar leaves it, first in More, and the next one fills its slot", () => {
    const out = takeOutOfBar(all, "workbench");
    expect(out.slice(0, BAR_SLOTS)).toEqual(["progress", "agents", "files", "jobs"]);
    expect(out[BAR_SLOTS]).toBe("workbench");
    expect(takeOutOfBar(all, "browser")).toBe(all);
  });
});
