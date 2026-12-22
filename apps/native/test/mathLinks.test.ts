import { describe, expect, test } from "bun:test";
import { linkMath, texLink, texOfLink } from "../src/mathLinks";

describe("linkMath", () => {
  test("an inline formula becomes a link carrying its TeX", () => {
    const out = linkMath("Area is $\\pi r^2$ here.");
    expect(out).toBe(`Area is [$\\pi r^2$](${texLink("\\pi r^2")}) here.`);
    expect(texOfLink(texLink("\\pi r^2"))).toBe("\\pi r^2");
  });

  test("prices, escaped dollars, display formulas, code and existing links stay as they are", () => {
    for (const text of [
      "It costs $5 and $10.",
      "Cost: \\$3 and \\$4",
      "$$\\int_0^1 t\\,dt$$",
      "Use `$x$` in code.",
      // The simulator's stream_math reply: a `$` before a code span does not close inside it.
      "It costs $5 and $10, which is plain text. Code stays code: `$x$`.",
      "```\nlet a = $b$;\n```\n",
      "See [the $x$ page](https://example.com).",
      "Still streaming $x^",
    ]) {
      expect(linkMath(text)).toBe(text);
    }
  });

  test("parentheses and unpaired brackets cannot break the link", () => {
    const tex = "f(x) = (a+b)^2 + [c]";
    const out = linkMath(`Take $${tex}$.`);
    expect(out).toBe(`Take [$${tex}$](${texLink(tex)}).`);
    expect(texLink(tex)).not.toMatch(/[()]/);
    // An unpaired bracket could pair with the link's own: left as plain math.
    expect(linkMath("Odd $a]b$ one")).toBe("Odd $a]b$ one");
    expect(linkMath("On $x \\in [0,1)$ only")).toBe("On $x \\in [0,1)$ only");
  });

  test("other addresses are not formulas", () => {
    expect(texOfLink("https://example.com")).toBeNull();
    expect(texOfLink("omp-tex:%E0%A4%A")).toBeNull();
  });
});
