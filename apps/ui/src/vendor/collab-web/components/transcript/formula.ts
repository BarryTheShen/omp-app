/**
 * Which formulas are never typeset. KaTeX, and the phone's typesetter, make as many columns as the number of an `alignat`
 * or an `alignedat` says, whatever its rows hold: one of eight digits took all the memory there is, again each time its
 * chat was opened. A formula that names commands of its own could write the number, or the environment's name, with one.
 */
const OWN_COMMANDS = /\\[gex]?def|\\let|newcommand|providecommand/;
const BEGIN = /\\begin\s*\{([^}]{0,1000})\}\s*(?:\[[^\]]{0,20}\]\s*)?(?:\{([^}]{0,20})\}|(\S))?/g;

/** Whether a formula asks for more columns than any has. */
export function asksTooMuch(tex: string): boolean {
  if (!tex.includes("\\begin")) return false;
  if (OWN_COMMANDS.test(tex)) return true;
  for (const [, named = "", braced, single] of tex.matchAll(BEGIN)) {
    const name = named.trim().replace(/\*$/, "").trim();
    if (name.includes("\\")) return true;
    if (name !== "alignat" && name !== "alignedat") continue;
    if (!/^\d{1,2}$/.test((braced ?? single ?? "").trim())) return true;
  }
  return false;
}

/**
 * Whether two dollar signs of a text have such a formula between them: for a Markdown reader that finds the formulas
 * itself. A formula goes over no empty line.
 */
export const enclosesTooMuch = (text: string): boolean =>
  text.includes("\\begin") &&
  text
    .split("$")
    .slice(1, -1)
    .some((part) => !/\n[ \t]*\n/.test(part) && asksTooMuch(part));
