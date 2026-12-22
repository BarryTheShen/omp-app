import { mkdirSync, writeFileSync } from "node:fs";
import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";

/** One step of one feature on one line. */
export interface Row {
  readonly line: string;
  readonly feature: string;
  readonly step: string;
  /** In ms; null: not while waited. */
  readonly reacts: number | null;
  readonly content: number | null;
  /** What came over the line meanwhile. */
  readonly kilobytes: number;
  readonly limit: number;
  /** What was over its limit. */
  readonly over: readonly string[];
  readonly problem?: string;
  /** What the page heard meanwhile, for a step over its limit. */
  readonly heard?: string;
}

const seconds = (ms: number | null): string => (ms === null ? "never" : (ms / 1_000).toFixed(1));

/** One table for each line: a feature a row, a step a column, a number over its limit in bold. */
export function tables(rows: readonly Row[]): string {
  const out: string[] = [];
  for (const line of new Set(rows.map((row) => row.line))) {
    const of = rows.filter((row) => row.line === line);
    const steps = [...new Set(of.map((row) => row.step))];
    out.push(`## ${line} line (seconds)`, "", `| Feature | ${steps.join(" | ")} |`);
    out.push(`|---|${steps.map(() => "---|").join("")}`);
    for (const feature of new Set(of.map((row) => row.feature))) {
      const cells = steps.map((step) => {
        const row = of.find((each) => each.feature === feature && each.step === step);
        if (row === undefined) return "";
        const said = seconds(row.content);
        const slow = row.over.includes("reacts") ? ` (reacts ${seconds(row.reacts)})` : "";
        return row.over.length > 0 ? `**${said}**${slow}` : said;
      });
      out.push(`| ${feature} | ${cells.join(" | ")} |`);
    }
    out.push("");
  }
  return out.join("\n");
}

/** Writes what every test measured into `test-results/bad-lines.json` and, as tables, `bad-lines.md`. */
export default class Table implements Reporter {
  readonly #rows: Row[] = [];

  onTestEnd(_test: TestCase, result: TestResult): void {
    for (const { name, body } of result.attachments)
      if (name === "rows" && body !== undefined)
        this.#rows.push(...(JSON.parse(body.toString()) as Row[]));
  }

  onEnd(_result: FullResult): void {
    if (this.#rows.length === 0) return;
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/bad-lines.json", `${JSON.stringify(this.#rows, null, 1)}\n`);
    writeFileSync("test-results/bad-lines.md", tables(this.#rows));
    console.log(`\n${tables(this.#rows)}`);
  }
}
