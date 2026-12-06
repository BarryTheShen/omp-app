import { describe, expect, test } from "bun:test";
import {
  beginningLine,
  folderTail,
  cycleRole,
  GOAL_SAID,
  goalTime,
  goalTokens,
  planName,
  roleTrack,
  showGoal,
  widgetsAt,
  withWidget,
} from "../qml/inchat.mjs";

describe("in-chat goal", () => {
  test("only a dropped or absent goal is hidden", () => {
    expect(showGoal(null)).toBe(false);
    expect(showGoal({ status: "active" })).toBe(true);
    expect(showGoal({ status: "dropped" })).toBe(false);
  });

  test("uses the web's wording for every goal state", () => {
    expect(GOAL_SAID).toEqual({
      active: "Working on it",
      paused: "Paused",
      "budget-limited": "Out of budget",
      complete: "Done",
      dropped: "Dropped",
    });
  });

  test("formats goal usage like the web details", () => {
    expect(goalTokens({ tokensUsed: 1200, tokenBudget: 10000 })).toBe("1.2k of 10.0k");
    expect(goalTime(65)).toBe("1m05s");
    expect(goalTime(3725)).toBe("1h02m");
    expect(planName("fix-the_login")).toBe("Fix the login");
  });
});

describe("in-chat roles", () => {
  const roles = [
    { role: "smol", provider: "p", modelId: "small" },
    { role: "unset" },
    { role: "default", provider: "p", modelId: "middle" },
    { role: "slow", provider: "p", modelId: "large" },
  ];

  test("track includes configured and unconfigured roles in server order", () => {
    expect(roleTrack(roles, "default")).toEqual({
      order: ["smol", "unset", "default", "slow"],
      current: "default",
    });
  });

  test("cycles configured roles in order and wraps both directions", () => {
    expect(cycleRole(roles, "smol", "forward")).toBe("default");
    expect(cycleRole(roles, "default", "forward")).toBe("slow");
    expect(cycleRole(roles, "slow", "forward")).toBe("smol");
    expect(cycleRole(roles, "smol", "backward")).toBe("slow");
    expect(cycleRole(roles.slice(0, 2), "smol", "forward")).toBe(null);
  });
});

describe("extension widgets", () => {
  test("re-setting moves a widget to the end, and empty lines clear it", () => {
    const a = { widgetKey: "a", widgetLines: ["one"] };
    const b = { widgetKey: "b", widgetLines: ["two"] };
    expect(withWidget(withWidget([], a), b).map((widget) => widget.key)).toEqual(["a", "b"]);
    expect(
      withWidget(withWidget([{ key: "a", lines: ["one"], placement: "aboveEditor" }], b), a).map(
        (widget) => widget.key,
      ),
    ).toEqual(["b", "a"]);
    expect(
      withWidget([{ key: "a", lines: ["one"], placement: "aboveEditor" }], { widgetKey: "a" }),
    ).toEqual([]);
  });

  test("filters by placement and host", () => {
    const widgets = [
      { key: "global", placement: "aboveEditor", lines: [] },
      { key: "other", placement: "aboveEditor", host: "other", lines: [] },
      { key: "below", placement: "belowEditor", lines: [] },
    ];
    expect(widgetsAt(widgets, "aboveEditor", "current").map((widget) => widget.key)).toEqual([
      "global",
    ]);
  });
});

describe("beginningLine", () => {
  test("names the day the chat began, as the web's band does", () => {
    expect(beginningLine("2026-12-05T20:00:01.000Z")).toMatch(/^Beginning of the chat · Dec [56], 2026$/);
    expect(beginningLine("")).toBe("Beginning of the chat");
    expect(beginningLine("not a date")).toBe("Beginning of the chat");
  });
});

test("folderTail names a long folder by its last two parts, as the web's welcome does", () => {
  expect(folderTail("/home/me/projects/omp-app")).toBe("…/projects/omp-app");
  expect(folderTail("/demo/folder")).toBe("/demo/folder");
});
