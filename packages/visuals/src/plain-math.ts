/**
 * Inline math (`$…$`, `\(…\)`) as plain Unicode text, for text a figure draws itself where no math renderer runs: a
 * chart's legend and row names (an SVG image). "Horizon $r_+$" reads "Horizon r₊", "$\Delta t^2$" "Δt²". What has no
 * Unicode form keeps its letters without the TeX around them: `\frac{a}{b}` is a/b, `\sqrt{x}` √x, an unknown command
 * its name. A lone `$` (a price) is left as it is: only a closed pair is math.
 */

const SUB: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  r: "ᵣ",
  s: "ₛ",
  t: "ₜ",
  u: "ᵤ",
  v: "ᵥ",
  x: "ₓ",
};

const SUP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  a: "ᵃ",
  b: "ᵇ",
  c: "ᶜ",
  d: "ᵈ",
  e: "ᵉ",
  f: "ᶠ",
  g: "ᵍ",
  h: "ʰ",
  i: "ⁱ",
  j: "ʲ",
  k: "ᵏ",
  l: "ˡ",
  m: "ᵐ",
  n: "ⁿ",
  o: "ᵒ",
  p: "ᵖ",
  r: "ʳ",
  s: "ˢ",
  t: "ᵗ",
  u: "ᵘ",
  v: "ᵛ",
  w: "ʷ",
  x: "ˣ",
  y: "ʸ",
  z: "ᶻ",
  "*": "*",
  "′": "′",
};

const COMMANDS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  cdot: "·",
  times: "×",
  div: "÷",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  sim: "∼",
  propto: "∝",
  equiv: "≡",
  infty: "∞",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  partial: "∂",
  nabla: "∇",
  sum: "Σ",
  prod: "Π",
  int: "∫",
  degree: "°",
  circ: "°",
  prime: "′",
  hbar: "ħ",
  ell: "ℓ",
  ldots: "…",
  dots: "…",
  cdots: "⋯",
  quad: " ",
  qquad: "  ",
  ",": " ",
  ";": " ",
  "!": "",
};

/** A script (`_`/`^` and what follows) in the small digits and letters it has, or `_(…)`/`^(…)` when one is missing. */
function script(body: string, table: Record<string, string>, mark: string): string {
  const chars = [...body];
  return chars.every((char) => table[char] !== undefined)
    ? chars.map((char) => table[char]).join("")
    : `${mark}(${body})`;
}

/** One piece of math as text. */
function mathText(tex: string): string {
  let out = tex;
  // \frac{a}{b} → a/b, \sqrt{x} → √x, \text{…} and friends → their text.
  out = out.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2");
  out = out.replace(/\\sqrt\{([^{}]*)\}/g, "√$1");
  out = out.replace(
    /\\(?:text|mathrm|mathbf|mathit|operatorname|textbf|textit|mathsf|boldsymbol)\{([^{}]*)\}/g,
    "$1",
  );
  out = out.replace(/\\left|\\right/g, "");
  // A command's name ends at the space after it, which TeX does not print: a letter it stands for (`\Delta t`) joins
  // what follows; an operator (`a \to 1`) keeps the space, as the rendered math spaces it.
  out = out.replace(
    /\\([A-Za-z]+)( ?)|\\([,;!])/g,
    (_whole, name: string | undefined, gap: string, mark: string) => {
      const value = COMMANDS[name ?? mark] ?? name ?? "";
      // A letter has an upper and a lower form (Δ, α); an operator (→, ≤) has neither. No `\p{L}`: Qt's JavaScript.
      return value.length === 1 && value.toLowerCase() !== value.toUpperCase()
        ? value
        : value + gap;
    },
  );
  out = out.replace(
    /_\{([^{}]*)\}|_(.)/g,
    (_whole, group: string | undefined, one: string | undefined) =>
      script(group ?? one ?? "", SUB, "_"),
  );
  out = out.replace(
    /\^\{([^{}]*)\}|\^(.)/g,
    (_whole, group: string | undefined, one: string | undefined) =>
      script(group ?? one ?? "", SUP, "^"),
  );
  return out.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * `text` with each inline math piece (`$…$`, `\(…\)`) written as plain text. A `$` opens math only when no space
 * follows it, and closes it only when no space comes before it and no digit after it (so "$5 and $10" stays prices).
 * Scanned by hand: the Qt app runs this too, and its JavaScript has no regular-expression lookbehind.
 */
export function plainMath(text: string): string {
  const source = text.replace(/\\\((.+?)\\\)/g, (_whole, tex: string) => mathText(tex));
  const space = (char: string | undefined) => char === undefined || /\s/.test(char);
  let out = "";
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf("$", at);
    if (open === -1) break;
    let close = -1;
    if (source[open - 1] !== "\\" && source[open + 1] !== "$" && !space(source[open + 1])) {
      // Math ends at the next `$` on its line, or there is none (Pandoc's rule): one that cannot close it (a space
      // before, a digit after: "$5 and $10") leaves the first `$` a dollar sign.
      const next = source.indexOf("$", open + 1);
      const line = source.indexOf("\n", open + 1);
      if (
        next !== -1 &&
        (line === -1 || next < line) &&
        !space(source[next - 1]) &&
        !/\d/.test(source[next + 1] ?? "")
      ) {
        close = next;
      }
    }
    if (close === -1) {
      out += source.slice(at, open + 1);
      at = open + 1;
      continue;
    }
    out += source.slice(at, open) + mathText(source.slice(open + 1, close));
    at = close + 1;
  }
  return out + source.slice(at);
}
