import { describe, expect, test } from "bun:test";
import { LACKS_NOTHING, lacksOf } from "../../ui/src/chat/harness";
import {
  BAR_SLOTS,
  EDIT_LABEL,
  EDIT_ROW,
  editIndexAt,
  editTop,
  moveTab,
  neighbour,
  normalizeOrder,
  PANEL_TABS,
  tabsOf,
  withOrder,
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
    expect(moveTab(all, "files", 0).slice(0, 2)).toEqual(["files", "workbench"]);
    expect(moveTab(all, "workbench", 99).at(-1)).toBe("workbench");
    expect(moveTab(all, "workbench", -3)).toEqual(all);
  });

  test("a chat whose program lacks a module's subject has no such module, and moving the others leaves its place", () => {
    const order = normalizeOrder(["files", "agents", "usage", "workbench", "ports"]);
    expect(tabsOf(order, LACKS_NOTHING)).toEqual(order);
    const shown = tabsOf(order, lacksOf([]));
    expect(shown).toEqual(["files", "usage", "ports", "browser", "access"]);
    // One of its subjects is enough.
    expect(tabsOf(order, lacksOf(["goal"]))).toContain("progress");
    expect(tabsOf(order, lacksOf([], ["todos"]))).toContain("progress");
    const moved = withOrder(order, moveTab(shown, "ports", 0));
    expect(moved.slice(0, 5)).toEqual(["ports", "agents", "files", "workbench", "usage"]);
    expect([...moved].sort()).toEqual([...all].sort());
  });

  test("a swipe on the bar goes to the module beside, and nowhere past either end", () => {
    const order = normalizeOrder(["workbench", "files", "progress"]);
    expect(neighbour(order, "files", 1)).toBe("progress");
    expect(neighbour(order, "files", -1)).toBe("workbench");
    expect(neighbour(order, "workbench", -1)).toBeNull();
    expect(neighbour(order, order.at(-1) ?? "access", 1)).toBeNull();
  });

  test("Edit's rows stack under 'In the bar', with the 'More' label's room before the first past the bar", () => {
    expect(editTop(0)).toBe(EDIT_LABEL);
    expect(editTop(1) - editTop(0)).toBe(EDIT_ROW);
    expect(editTop(BAR_SLOTS) - editTop(BAR_SLOTS - 1)).toBe(EDIT_ROW + EDIT_LABEL);
    expect(editTop(BAR_SLOTS + 1) - editTop(BAR_SLOTS)).toBe(EDIT_ROW);
  });

  test("a row dragged over another row takes its place, every place of the list", () => {
    for (let index = 0; index < all.length; index++)
      expect(editIndexAt(editTop(index) + EDIT_ROW / 2, all.length)).toBe(index);
  });

  test("over the 'More' label, the upper half is the bar's last place and the lower half More's first", () => {
    const label = editTop(BAR_SLOTS - 1) + EDIT_ROW;
    expect(editIndexAt(label + 2, all.length)).toBe(BAR_SLOTS - 1);
    expect(editIndexAt(label + EDIT_LABEL - 2, all.length)).toBe(BAR_SLOTS);
  });

  test("a row dragged past either end of the list takes the first or the last place", () => {
    expect(editIndexAt(-200, all.length)).toBe(0);
    expect(editIndexAt(editTop(all.length) + 500, all.length)).toBe(all.length - 1);
  });
});
