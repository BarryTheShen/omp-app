// omp's settings that are a table, a name and a value a row, as the web's settings/tables.ts. A table: `name` (what a row's
// name is) and `nameLike`, `says` (what its value is) and `like`; `takes` "lines" (several texts in their order, one a line),
// "text", "number" or "choice" (one of `choices`); `oneAsText`: one line alone is saved as a text; `fields`: a list of
// objects with these two fields, whose order matters, instead of one object of names. `tools/tables.test.ts` holds these to
// the web's.
const APPROVALS = [
  { value: "allow", label: "Allow" },
  { value: "prompt", label: "Ask" },
  { value: "deny", label: "Block" },
];

const TIERS = [
  { value: "inherit", label: "As the chat" },
  { value: "none", label: "None" },
  { value: "auto", label: "Auto" },
  { value: "default", label: "Default" },
  { value: "flex", label: "Flex" },
  { value: "scale", label: "Scale" },
  { value: "priority", label: "Priority" },
  { value: "ultrafast", label: "Ultrafast" },
];

const TABLES = {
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
export function tableOf(key) {
  return TABLES[key];
}

const isText = (value) => typeof value === "string" || typeof value === "number";

function textOf(table, value) {
  if (table.takes === "lines" && Array.isArray(value)) return value.every(isText) ? value.join("\n") : null;
  // omp's older files say on and off as true and false.
  if (typeof value === "boolean") return table.takes === "text" ? (value ? "on" : "off") : null;
  if (!isText(value)) return null;
  const text = String(value);
  return table.choices === undefined || table.choices.some((choice) => choice.value === text) ? text : null;
}

/** A table's rows (`{name, text}`, a line an entry); null for a value with something in it the rows cannot show, which stays JSON. */
export function rowsOf(table, value) {
  if (value === undefined || value === null) return [];
  if (typeof value !== "object") return null;
  const fields = table.fields;
  if ((fields !== undefined) !== Array.isArray(value)) return null;
  const pairs = fields === undefined
    ? Object.entries(value)
    : value.map((each) => {
        const row = each ?? {};
        const known = Object.keys(row).every((key) => fields.includes(key));
        return known ? [row[fields[0]], row[fields[1]]] : [undefined, undefined];
      });
  const rows = [];
  for (const [name, each] of pairs) {
    const text = textOf(table, each);
    if (typeof name !== "string" || text === null) return null;
    rows.push({ name: name, text: text });
  }
  return rows;
}

const linesIn = (text) => text.split("\n").map((line) => line.trim()).filter((line) => line !== "");

/** The rows as omp keeps them (`{value}`), or what is wrong with them (`{wrong}`). A row with neither a name nor a value is none. */
export function tableValue(table, rows) {
  const pairs = [];
  const names = [];
  const its = table.name.toLowerCase();
  for (const row of rows) {
    const name = row.name.trim();
    const text = row.text.trim();
    if (name === "" && (text === "" || table.takes === "choice")) continue;
    if (name === "") return { wrong: `Type the ${its} of “${linesIn(text)[0]}”.` };
    if (names.includes(name) && table.fields === undefined) return { wrong: `${name} is there twice.` };
    names.push(name);
    if (table.takes === "lines") {
      const lines = linesIn(text);
      pairs.push([name, table.oneAsText === true && lines.length === 1 ? lines[0] : lines]);
      continue;
    }
    if (text === "") return { wrong: `${name} has no value.` };
    const whole = /^\d+$/.test(text) && Number(text) > 0;
    if (table.takes === "number" && !whole) return { wrong: `${name} takes a whole number above 0.` };
    pairs.push([name, whole ? Number(text) : text]);
  }
  const fields = table.fields;
  const keep = (value, name, each) => {
    value[name] = each;
    return value;
  };
  return {
    value: fields === undefined
      ? pairs.reduce((all, [name, value]) => keep(all, name, value), {})
      : pairs.map(([name, value]) => keep(keep({}, fields[0], name), fields[1], value)),
  };
}

/** A new row, on the first of the choices. */
export function newRow(table) {
  return { name: "", text: table.choices === undefined ? "" : table.choices[0].value };
}

/** `rows` with the one at `at` changed by `part`, or without it (`part` null). */
export function changed(rows, at, part) {
  const out = [];
  rows.forEach((row, index) => {
    if (index !== at) out.push(row);
    else if (part !== null) out.push(Object.assign({}, row, part));
  });
  return out;
}
