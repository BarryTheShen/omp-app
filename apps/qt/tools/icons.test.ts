import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FILES, OUT, svgFor, svgOf } from "./lucide-icons";

describe("the web app's icons in the Qt app", () => {
  test("each icon is the web's own shape, and the app's build carries it", async () => {
    const build = readFileSync(join(import.meta.dir, "../build.rs"), "utf8");
    for (const name of FILES) {
      expect({ name, svg: readFileSync(join(OUT, `${name}.svg`), "utf8") }).toEqual({
        name,
        svg: await svgFor(name),
      });
      expect({ name, listed: build.includes(`"qml/icons/${name}.svg"`) }).toEqual({ name, listed: true });
    }
  });

  test("an icon keeps every part of lucide's drawing, without React's keys", () => {
    expect(
      svgOf([
        ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
        ["circle", { cx: 12, cy: 12, r: 1, key: "41hilf" }],
      ]),
    ).toContain('  <path d="M18 6 6 18"/>\n  <circle cx="12" cy="12" r="1"/>');
  });
});
