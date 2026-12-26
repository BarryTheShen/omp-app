import { describe, expect, test } from "vitest";
import { asksTooMuch, enclosesTooMuch } from "../vendor/collab-web/components/transcript/formula";

const ENDLESS = [
  String.raw`\begin{alignat}{99999999}x\end{alignat}`,
  String.raw`\begin {alignat*} {999} x \end{alignat*}`,
  String.raw`\begin{ alignat }{ 00000000000000000000099999999 }x\end{alignat}`,
  String.raw`\begin{alignedat}[t]{9999999}x\end{alignedat}`,
  String.raw`\def\n{9999999}\begin{alignat}{\n}x\end{alignat}`,
  String.raw`\def\e{alignat}\begin{\e}{9999999}x\end{\e}`,
  String.raw`\renewcommand{\n}{9999999}\begin{alignat}{\n}x\end{alignat}`,
];
const PLAIN = [
  String.raw`\begin{alignat}{2} x &= 1 & y &= 2 \end{alignat}`,
  String.raw`\begin{alignedat}{12} x &= 1 \end{alignedat}`,
  String.raw`\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}`,
  String.raw`\def\half{\frac{1}{2}} \half + \half`,
  String.raw`\left( x \right)`,
];

describe("a formula that asks for a million columns", () => {
  test.each(ENDLESS)("is not typeset: %s", (tex) => expect(asksTooMuch(tex)).toBe(true));
  test.each(PLAIN)("others are: %s", (tex) => expect(asksTooMuch(tex)).toBe(false));

  test("is found between the dollar signs of a text, whatever stands around it", () => {
    for (const tex of ENDLESS) expect(enclosesTooMuch(`Say \`$\` and $$${tex}$$ too`)).toBe(true);
    for (const tex of PLAIN) expect(enclosesTooMuch(`It is $${tex}$ here`)).toBe(false);
    // Words about commands, in another paragraph than the formulas.
    expect(
      enclosesTooMuch("With $x$.\n\nUse `\\newcommand` before `\\begin{document}`.\n\nThen $y$."),
    ).toBe(false);
  });

  test("a long text of openings is looked through at once", () => {
    const began = performance.now();
    asksTooMuch(String.raw`\begin{`.repeat(15_000));
    asksTooMuch(`\\begin{alignat}${" ".repeat(100_000)}`);
    expect(performance.now() - began).toBeLessThan(500);
  });
});
