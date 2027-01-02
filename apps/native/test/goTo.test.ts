import { expect, test } from "bun:test";
import { placesFound } from "../src/goTo";

const labels = (typed: string, there: { wide?: boolean; programs?: boolean } = {}): string[] =>
  placesFound(typed, { wide: true, programs: false, ...there }).map((each) => each.label);

test("finds the app's places by the beginnings of their words, those named so first", () => {
  expect(labels("usa")).toEqual(["Side panel: Usage", "Dashboard"]);
  expect(labels("side fil")).toEqual(["Side panel: Files"]);
  expect(labels("dark")).toEqual(["Settings: Appearance"]);
  expect(labels("  Dash ")).toEqual(["Dashboard"]);
});

test("shows a few, and none for what is only inside a word or not typed yet", () => {
  expect(labels("settings").length).toBe(4);
  expect(labels("settings")[0]).toBe("Settings");
  expect(labels("ettings")).toEqual([]);
  expect(labels(" ")).toEqual([]);
});

test("the side panel is a place only where a window has it beside the chats", () => {
  expect(labels("usage", { wide: false })).toEqual(["Dashboard"]);
});

test("New chats' setting is a place only where there is a program to choose for them", () => {
  expect(labels("new chats")).toEqual([]);
  expect(labels("new chats", { programs: true })).toEqual(["Settings: New chats"]);
});
