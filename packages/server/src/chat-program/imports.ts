/**
 * Files that a file of instructions brings in, as omp and Claude Code have it: `@path` at the start of a line or after a
 * space stands for what is in that file. Paths go from the file's own folder or, with `~/`, from the home folder; `\ ` is
 * a space in one. In code, and where there is no such file, it stays as it is written.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** So many files one in another, and so many in all: each may name the next one twice. */
const DEEPEST = 5;
const MOST = 256;

const NAMED = /(^|[ \t])@([./~\w-](?:\\ |\S)*)/g;
/** What ends the sentence rather than the path. */
const ENDS_SENTENCE = /[.,;:!?)\]}"']+$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

export function withImports(text: string, path: string, home: string): string {
  let taken = 0;

  /** `within`: the files it stands in, which it cannot bring in again, itself the last. */
  const whole = (text: string, within: readonly string[]): string => {
    if (within.length > DEEPEST) return text;
    let fence: string | undefined;
    return text
      .split("\n")
      .map((line) => {
        const [, marks] = FENCE.exec(line) ?? [];
        if (fence === undefined && marks === undefined) return lineOf(line, within);
        if (fence === undefined) fence = marks;
        else if (marks?.startsWith(fence)) fence = undefined;
        return line;
      })
      .join("\n");
  };

  const lineOf = (line: string, within: readonly string[]): string =>
    line.replace(NAMED, (all, before: string, named: string, at: number) => {
      const ticks = line.slice(0, at).match(/`+/g)?.length ?? 0;
      const name = named.replace(ENDS_SENTENCE, "");
      if (ticks % 2 === 1 || name === "" || taken === MOST) return all;
      const file = resolve(
        dirname(within.at(-1) ?? path),
        name.replaceAll("\\ ", " ").replace(/^~(?=\/|$)/, () => home),
      );
      const text = within.includes(file) ? undefined : read(file);
      if (text === undefined) return all;
      taken += 1;
      return `${before}${whole(text, [...within, file])}${named.slice(name.length)}`;
    });

  return text.includes("@") ? whole(text, [path]) : text;
}

function read(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}
