import { describe, expect, test } from "bun:test";
import { qtColor } from "./themesColor";

describe("CSS colours as Qt reads them", () => {
  test("hex in its four lengths, alpha moved to the front", () => {
    expect(qtColor("#abc")).toBe("#ffaabbcc");
    expect(qtColor("#abcd")).toBe("#ddaabbcc");
    expect(qtColor("#08080a")).toBe("#ff08080a");
    expect(qtColor("#08080a80")).toBe("#8008080a");
  });

  test("rgb in the space and the comma syntax, alpha as a fraction or a percent", () => {
    expect(qtColor("rgb(255 255 255 / 7%)")).toBe("#12ffffff");
    expect(qtColor("rgb(0 0 0 / 55%)")).toBe("#8c000000");
    expect(qtColor("rgba(255, 0, 0, 0.5)")).toBe("#80ff0000");
    expect(qtColor("rgb(10, 20, 30)")).toBe("#ff0a141e");
  });

  test("what is no colour is left out", () => {
    expect(qtColor("dark")).toBeNull();
    expect(qtColor("12px")).toBeNull();
    expect(qtColor("color-mix(in srgb, red 50%, blue)")).toBeNull();
    expect(qtColor("#abcde")).toBeNull();
  });
});
