import { describe, expect, test } from "bun:test";
import { TOURS as WEB_TOURS, UPDATES as WEB_UPDATES } from "../../ui/src/tour/tours";
import {
  nextStep,
  previousStep,
  TOURS,
  tourStep,
  UPDATES,
  updatesNewestFirst,
} from "../qml/tours.mjs";

const namedTarget = (selector: string | null) => {
  if (selector === null) return null;
  const matches = selector.match(/\[data-tour="([^"]+)"\]/g);
  return matches && matches.length > 0 ? matches[matches.length - 1].slice(12, -2) : null;
};
const qtTarget = (selector: string | null, target: string | null) => {
  if (target === "btw-panel") return "questions";
  if (target !== null) return target;
  return selector === "[data-blank-window]" ? "blank-window"
    : selector === "[data-slot=\"dropdown-menu-content\"]" ? "thinking-menu"
    : selector === "[data-tab][data-split]:not([data-hidden])" ? "pane-frame"
    : selector === "chat-list" ? "chat-list" : null;
};

describe("tours", () => {
  test("preserves every web tour and step in order, with its Qt target and action", () => {
    expect(TOURS).toHaveLength(212);
    expect(TOURS.map((tour) => tour.id)).toEqual(WEB_TOURS.map((tour) => tour.id));
    for (let index = 0; index < WEB_TOURS.length; index++) {
      const source = WEB_TOURS[index];
      const port = TOURS[index];
      expect([port.title, port.minutes, port.sandbox]).toEqual([source.title, source.minutes, source.sandbox]);
      expect(port.steps).toHaveLength(source.steps.length);
      for (let stepIndex = 0; stepIndex < source.steps.length; stepIndex++) {
        const original = source.steps[stepIndex];
        const copied = port.steps[stepIndex];
        expect([copied.target, copied.qtTarget, copied.title, copied.text]).toEqual([
          namedTarget(original.target),
          qtTarget(original.target, namedTarget(original.target)),
          original.title,
          original.text,
        ]);
        const action = original.action.kind === "appears" || original.action.kind === "disappears"
          ? { ...original.action, selector: qtTarget(original.action.selector, namedTarget(original.action.selector)) }
          : original.action;
        expect(copied.action).toEqual(action);
        for (const flag of ["centred", "desktopOnly", "phoneOnly", "notOnPhone", "tabletOnly", "throughOverlay"]) {
          expect(copied[flag]).toBe(original[flag]);
        }
      }
    }
    expect(TOURS.find((tour) => tour.id === "omp-19-4-1")?.steps[0].target).toBe("message-box");
    expect(TOURS.find((tour) => tour.id === "setup-2026-11-23")?.steps[0].target).toBeNull();
    expect(TOURS.find((tour) => tour.id === "workspaces-2026-11-02")?.steps[1].qtTarget).toBe("blank-window");
    expect(TOURS.find((tour) => tour.id === "arrange-2026-10-30")?.steps[0].action.selector).toBe("pane-frame");
  });

  test("moves within the first and last supported tour steps", () => {
    const tour = TOURS.find((item) => item.supported);
    expect(tour).toBeDefined();
    expect(previousStep(0)).toBe(0);
    expect(nextStep(tour, 0)).toBe(Math.min(1, tour.steps.length - 1));
    expect(nextStep(tour, 99)).toBe(tour.steps.length - 1);
    expect(tourStep(tour, -1)).toBeNull();
  });

  test("keeps updates newest first with complete tour references", () => {
    expect(UPDATES).toHaveLength(WEB_UPDATES.length);
    expect(UPDATES.map((update) => update.tours)).toEqual(
      WEB_UPDATES.map((update) => update.tours.map((tour) => tour.id)),
    );
    const updates = updatesNewestFirst(UPDATES);
    expect(updates.map((update) => Date.parse(update.when))).toEqual(
      [...updates].map((update) => Date.parse(update.when)).sort((a, b) => b - a),
    );
    const ids = new Set(TOURS.map((tour) => tour.id));
    expect(ids.size).toBe(TOURS.length);
    for (const update of updates) {
      expect(Number.isNaN(Date.parse(update.when))).toBe(false);
      expect(update.tours.length).toBeGreaterThan(0);
      for (const tourId of update.tours) expect(ids.has(tourId)).toBe(true);
    }
  });
});
