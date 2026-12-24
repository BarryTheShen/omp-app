import type { JsonValue } from "@omp-app/contracts";
import type { Choice } from "./model";

/**
 * omp's settings that are a table: a name and a value a row. omp's terminal edits them as JSON; the app shows the rows,
 * on the web and on the phone.
 */
export interface Table {
  /** What a row's name is, and one as an example: `Tool`, `bash`. */
  readonly name: string;
  readonly nameLike: string;
  /** What its value is, and one as an example. */
  readonly says: string;
  readonly like?: string;
  /** Several texts in their order, one a line; one text; a whole number; or one of `choices`. */
  readonly takes: "lines" | "text" | "number" | "choice";
  readonly choices?: readonly Choice[];
  /** One line alone is saved as a text, as omp's own editor saves it. */
  readonly oneAsText?: true;
  /** A list of objects with these two fields, whose order matters, instead of one object of names. */
  readonly fields?: readonly [name: string, value: string];
}

const APPROVALS: readonly Choice[] = [
  { value: "allow", label: "Allow" },
  { value: "prompt", label: "Ask" },
  { value: "deny", label: "Block" },
];

const TIERS: readonly Choice[] = [
  { value: "inherit", label: "As the chat" },
  { value: "none", label: "None" },
  { value: "auto", label: "Auto" },
  { value: "default", label: "Default" },
  { value: "flex", label: "Flex" },
  { value: "scale", label: "Scale" },
  { value: "priority", label: "Priority" },
  { value: "ultrafast", label: "Ultrafast" },
];

const TABLES: Readonly<Record<string, Table>> = {
  "retry.fallbackChains": {
    name: "Role or model",
    nameLike: "default",
    says: "Goes on with, in this order, one a line",
    like: "openai/gpt-4o-mini",
    takes: "lines",
  },
  "tools.approval": {
    name: "Tool",
    nameLike: "bash",
    says: "What it may do",
    takes: "choice",
    choices: APPROVALS,
  },
  "bash.patterns": {
    name: "Command",
    nameLike: "git status*",
    says: "What it may do",
    takes: "choice",
    choices: APPROVALS,
    fields: ["match", "approval"],
  },
  "task.agentModelOverrides": {
    name: "Agent",
    nameLike: "task",
    says: "Its model, or several to try in this order, one a line",
    like: "openai/gpt-4o-mini",
    takes: "lines",
    oneAsText: true,
  },
  "task.agentServiceTierOverrides": {
    name: "Agent",
    nameLike: "task",
    says: "Its service tier",
    takes: "choice",
    choices: TIERS,
  },
  "task.agentCompactionThresholdOverrides": {
    name: "Agent",
    nameLike: "task",
    says: "Compacts at",
    like: "80% or 90000",
    takes: "text",
  },
  "task.agentPrewalk": {
    name: "Agent",
    nameLike: "task",
    says: "Hands off to a cheaper model",
    like: "on, off or a model",
    takes: "text",
  },
  "task.agentAdvisor": {
    name: "Agent",
    nameLike: "task",
    says: "Its advisor",
    like: "on, off or a model",
    takes: "text",
  },
  "providers.maxInFlightRequests": {
    name: "Provider",
    nameLike: "anthropic",
    says: "Requests at once",
    like: "4",
    takes: "number",
  },
};

/** The table a setting is; undefined for any other. */
export const tableOf = (key: string): Table | undefined => TABLES[key];

/** A row as it is typed: `text` is its value, a line an entry where it takes several. */
export interface TableRow {
  readonly name: string;
  readonly text: string;
}

const isText = (value: unknown): value is string | number =>
  typeof value === "string" || typeof value === "number";

const textOf = (table: Table, value: unknown): string | null => {
  if (table.takes === "lines" && Array.isArray(value))
    return value.every(isText) ? value.join("\n") : null;
  // omp's older files say on and off as true and false.
  if (typeof value === "boolean") return table.takes === "text" ? (value ? "on" : "off") : null;
  if (!isText(value)) return null;
  const text = String(value);
  return table.choices === undefined || table.choices.some((choice) => choice.value === text)
    ? text
    : null;
};

/** A table's rows; null for a value with something in it the rows cannot show, which stays JSON. */
export function rowsOf(table: Table, value: unknown): readonly TableRow[] | null {
  if (value === undefined || value === null) return [];
  if (typeof value !== "object") return null;
  const { fields } = table;
  if ((fields !== undefined) !== Array.isArray(value)) return null;
  const pairs: readonly (readonly [unknown, unknown])[] =
    fields === undefined
      ? Object.entries(value)
      : (value as readonly unknown[]).map((each) => {
          const row = (each ?? {}) as Record<string, unknown>;
          const known = Object.keys(row).every((key) => fields.includes(key));
          return known ? [row[fields[0]], row[fields[1]]] : [undefined, undefined];
        });
  const rows: TableRow[] = [];
  for (const [name, each] of pairs) {
    const text = textOf(table, each);
    if (typeof name !== "string" || text === null) return null;
    rows.push({ name, text });
  }
  return rows;
}

const linesIn = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The rows as omp keeps them, or what is wrong with them. A row with neither a name nor a value is none. */
export function tableValue(
  table: Table,
  rows: readonly TableRow[],
): { readonly value: JsonValue } | { readonly wrong: string } {
  const pairs: [string, JsonValue][] = [];
  const names = new Set<string>();
  const its = table.name.toLowerCase();
  for (const row of rows) {
    const name = row.name.trim();
    const text = row.text.trim();
    if (name === "" && (text === "" || table.takes === "choice")) continue;
    if (name === "") return { wrong: `Type the ${its} of “${linesIn(text)[0]}”.` };
    if (names.has(name) && table.fields === undefined) return { wrong: `${name} is there twice.` };
    names.add(name);
    if (table.takes === "lines") {
      const lines = linesIn(text);
      pairs.push([name, table.oneAsText === true && lines.length === 1 ? (lines[0] ?? "") : lines]);
      continue;
    }
    if (text === "") return { wrong: `${name} has no value.` };
    const whole = /^\d+$/.test(text) && Number(text) > 0;
    if (table.takes === "number" && !whole)
      return { wrong: `${name} takes a whole number above 0.` };
    pairs.push([name, whole ? Number(text) : text]);
  }
  const { fields } = table;
  return {
    value:
      fields === undefined
        ? Object.fromEntries(pairs)
        : pairs.map(([name, value]) => ({ [fields[0]]: name, [fields[1]]: value })),
  };
}

/** A new row, on the first of the choices. */
export const newRow = (table: Table): TableRow => ({
  name: "",
  text: table.choices?.[0]?.value ?? "",
});
