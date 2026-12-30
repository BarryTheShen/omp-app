/** A formula while a reply writes it (`openFormula.ts`). */
import { expect, test } from "vitest";
import { withoutOpenFormula } from "./openFormula";

/** The text at each letter it is written by. */
const written = (text: string) =>
  Array.from({ length: text.length }, (_, at) => withoutOpenFormula(text.slice(0, at + 1)));

const FORMULAS = [
  "$E_n = \\frac{n^2 h^2}{8mL^2}$",
  "\\(E_1 = \\frac{h^2}{8mL^2}\\)",
  "$$\\psi_n(x) = \\sqrt{\\tfrac{2}{L}}\\,\\sin\\left(\\tfrac{n\\pi x}{L}\\right)$$",
  "\\[\\int_0^L |\\psi_n|^2 dx = 1\\]",
  "$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$",
];

test.each(FORMULAS)("%s shows only once it is whole, and the text never gets shorter", (formula) => {
  const [before, after] = ["Inside the box, so ", ".\n\nThe next words"];
  const shown = written(before + formula + after);
  for (const [at, text] of shown.entries()) {
    expect(text.length).toBeGreaterThanOrEqual(shown[at - 1]?.length ?? 0);
    if (at >= before.length && at < before.length + formula.length - 1) expect(text).toBe(before);
    if (at >= before.length + formula.length) expect(text).toContain(formula);
  }
  expect(shown.at(-1)).toBe(before + formula + after);
});

test.each([
  "It costs $5 and $10 a month, which is little",
  "Set $HOME to your folder and start it again",
  "Two formulas, $a$ and $b$, and then",
  "The code `$x` is a name, and `\\(` a sign",
  "```sh\necho $HOME\nexit $",
  "```sh\necho $HOME\n\necho $$",
  "```tex\n$$x$$\n```\n\nand a price of $5",
  "A folder C:\\Users\\me and more",
])("%s: nothing of it is held back", (text) => {
  expect(withoutOpenFormula(text)).toBe(text);
});

test.each(["It costs $10 a month, in code ", "Set $HOME to your folder, in code "])(
  "%s`$x`: the sign in the code closes nothing while the code is written",
  (before) => {
    for (const code of ["`$x`", "``$y``", "`echo $HOME`"]) {
      const text = `${before}${code}, and so on.`;
      const [opens, sign] = [before.length, before.length + code.indexOf("$")];
      for (const [end, shown] of written(text).entries()) {
        if (end < opens) continue;
        const whole = end >= opens + code.length - 1;
        expect(shown).toBe(text.slice(0, whole ? end + 1 : Math.min(end + 1, sign)));
      }
    }
  },
);

test.each([
  "```sh\necho 5 $ 6 `$x",
  "It costs $10 a month.\nThe name is `$x",
])("%s: of a code that is open, too", (text) => {
  expect(withoutOpenFormula(text)).toBe(text);
});

test("what goes on far longer than a formula is shown as it is", () => {
  const text = `The process $$ is the shell itself. ${"It runs on. ".repeat(100)}`;
  expect(withoutOpenFormula(text)).toBe(text);
});
