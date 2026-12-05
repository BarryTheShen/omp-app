import { describe, expect, test } from "bun:test";
import {
  nextStep,
  previousStep,
  TOURS,
  tourStep,
  UPDATES,
  updatesNewestFirst,
} from "../qml/tours.mjs";

describe("tours", () => {
  test("moves within the first and last supported tour steps", () => {
    const tour = TOURS.find((item) => item.supported);
    expect(tour).toBeDefined();
    expect(previousStep(0)).toBe(0);
    expect(nextStep(tour, 0)).toBe(Math.min(1, tour.steps.length - 1));
    expect(nextStep(tour, 99)).toBe(tour.steps.length - 1);
    expect(tourStep(tour, -1)).toBeNull();
  });

  test("updates are newest first with parseable dates and complete tour references", () => {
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
