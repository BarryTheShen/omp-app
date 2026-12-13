import { expect, test } from "bun:test";
import { bracketMath } from "../src/mathDelimiters";

test("LaTeX's bracket delimiters become the dollar ones the phone's Markdown reads", () => {
  expect(
    bracketMath("The normalisation condition is:\n\n\\[\\int_0^L |\\psi_n|^2\\,dx = 1\\]\n"),
  ).toBe("The normalisation condition is:\n\n$$\\int_0^L |\\psi_n|^2\\,dx = 1$$\n");
  expect(bracketMath("in the other notation is \\(E_1 = \\frac{h^2}{8mL^2}\\).")).toBe(
    "in the other notation is $E_1 = \\frac{h^2}{8mL^2}$.",
  );
  expect(bracketMath("\\[\n  a = b\n\\]")).toBe("$$a = b$$");
});

test("code blocks and code spans keep their delimiters, and an unclosed one waits for its end", () => {
  const fenced = "```tex\n\\[x\\]\n```\n";
  expect(bracketMath(fenced)).toBe(fenced);
  expect(bracketMath("Write `\\(x\\)` for inline math.")).toBe("Write `\\(x\\)` for inline math.");
  expect(bracketMath("Streaming \\[\\int_0^L")).toBe("Streaming \\[\\int_0^L");
  expect(bracketMath("It costs $5 and $10.")).toBe("It costs $5 and $10.");
});
