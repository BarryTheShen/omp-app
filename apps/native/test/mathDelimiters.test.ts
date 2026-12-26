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

test("a text with a formula no typesetter gets done with shows as its source", () => {
  const endless = "\\begin{alignat}{99999999} x \\end{alignat}";
  expect(bracketMath(`So \\[${endless}\\] and $x$.`)).toBe(
    `So \\$\\$${endless}\\$\\$ and \\$x\\$.`,
  );
  // Dollar signs that were plain stay so, and a backslash before one does not bring it back.
  expect(bracketMath(`\\$5, \\\\$${endless}$`)).toBe(`\\$5, \\\\\\$${endless}\\$`);
  const fine = "$\\begin{alignat}{2} x &= 1 \\end{alignat}$";
  expect(bracketMath(fine)).toBe(fine);
});

test("code blocks and code spans keep their delimiters, and an unclosed one waits for its end", () => {
  const fenced = "```tex\n\\[x\\]\n```\n";
  expect(bracketMath(fenced)).toBe(fenced);
  expect(bracketMath("Write `\\(x\\)` for inline math.")).toBe("Write `\\(x\\)` for inline math.");
  expect(bracketMath("Streaming \\[\\int_0^L")).toBe("Streaming \\[\\int_0^L");
  expect(bracketMath("It costs $5 and $10.")).toBe("It costs $5 and $10.");
});
