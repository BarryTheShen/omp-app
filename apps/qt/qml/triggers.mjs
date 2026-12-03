// The message box's `/` and `@` menu and omp's `!`/`$` runs, as the web app's box reads its text
// (`apps/ui/src/chat/triggers.ts`, `apps/ui/src/btw/btw.ts`), held to them by `tools/triggers.test.ts`.

/** `@"` and a name in quotes, open up to the caret. */
const QUOTED = /(?:^|\s)@"([^"\n]*)$/;
/** `@` and one word that does not start with a quote. */
const WORD = /(?:^|\s)@((?:[^\s@"][^\s@]*)?)$/;
/** `@` and words with one space before each after the first; the last may still be empty. */
const SPACED = /(?:^|\s)@([^\s@"][^\s@]*(?: [^\s@]+)* [^\s@]*)$/;
/** omp's Hide Secrets placeholder at the start: a word of a message, never Python's `$$`. */
const SECRET_AT_START = /^\$\$(?:([A-Z0-9]+)_)?[A-Z0-9]{8,}(?::[ULCM])?\$\$/;

/**
 * The trigger the caret is in, or null: `{kind: "command", query, start, end}` for omp's `/` commands (the box's
 * first word, no space yet), or `{kind: "file", form: "word"|"quoted"|"spaced", query, start, end}` for an `@`
 * mention. `start` and `end` are the text a chosen row replaces. A mention already taken (`taken`, the labels the box
 * shows) is finished.
 */
export function findTrigger(text, caret, taken) {
  const before = text.slice(0, caret);
  const command = /^\/(\S*)$/.exec(before);
  if (command !== null) {
    const rest = (/^\S*/.exec(text.slice(caret)) || [""])[0];
    return { kind: "command", query: command[1] ?? "", start: 0, end: caret + rest.length };
  }
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const after = text.slice(caret);
  const restOfWord = (/^\S*/.exec(after) || [""])[0];
  const quoted = QUOTED.exec(line);
  if (quoted !== null) {
    const query = quoted[1] ?? "";
    const closing = /^[^"\n]*"/.exec(after);
    const rest = closing !== null ? closing[0] : restOfWord;
    const start = caret - query.length - 2;
    return { kind: "file", form: "quoted", query: query, start: start, end: caret + rest.length };
  }
  const word = WORD.exec(line);
  const match = word ?? SPACED.exec(line);
  if (match === null) return null;
  const typed = `@${match[1] ?? ""}`;
  const labels = taken ?? [];
  for (let i = 0; i < labels.length; i += 1) {
    if (typed === labels[i] || typed.startsWith(`${labels[i]} `)) return null;
  }
  const query = match[1] ?? "";
  return {
    kind: "file",
    form: word !== null ? "word" : "spaced",
    query: query,
    start: caret - query.length - 1,
    end: caret + restOfWord.length,
  };
}

/** omp's commands whose name or alias holds the query, those that start with it first. */
export function matchCommands(commands, query) {
  const wanted = query.toLowerCase();
  const names = (command) => [command.name].concat(command.aliases ?? []);
  const starts = commands.filter((command) => names(command).some((name) => name.toLowerCase().startsWith(wanted)));
  const contains = commands.filter(
    (command) => starts.indexOf(command) < 0 && names(command).some((name) => name.toLowerCase().includes(wanted)),
  );
  return starts.concat(contains);
}

/** A file mention as omp reads it: `@path`, quoted when the path holds a space or a quote, then a space. */
export function mentionText(path) {
  return /[\s"']/.test(path) ? `@"${path.replace(/"/g, '\\"')}" ` : `@${path} `;
}

/** A folder mention that keeps the menu in the folder (`path` ends with `/`), its quote left open when it needs one. */
export function folderMention(path) {
  return /[\s"']/.test(path) ? `@"${path.replace(/"/g, '\\"')}` : `@${path}`;
}

/** The text with a trigger's span replaced, and where the caret goes. */
export function replaceTrigger(text, trigger, replacement) {
  return {
    text: text.slice(0, trigger.start) + replacement + text.slice(trigger.end),
    caret: trigger.start + replacement.length,
  };
}

/**
 * omp's shell prefixes: `!` runs bash and `$` Python, both recorded in the chat; doubled (`!!`, `$$`) the run stays out
 * of the model's context. `{method, input, excludeFromContext}`, or null for a message.
 */
export function shellRun(text) {
  if (SECRET_AT_START.test(text)) return null;
  const prefixes = ["!!", "$$", "!", "$"];
  let prefix = null;
  for (let i = 0; i < prefixes.length; i += 1) {
    if (text.startsWith(prefixes[i])) {
      prefix = prefixes[i];
      break;
    }
  }
  if (prefix === null) return null;
  return {
    method: prefix.startsWith("!") ? "bash" : "python",
    input: text.slice(prefix.length).trim(),
    excludeFromContext: prefix.length === 2,
  };
}

/** `/btw`, the side question, as the web lists it: after omp's built-in commands, unless omp lists it itself. */
export const BTW_COMMAND = {
  name: "btw",
  description: "Ask a side question, or browse this session's BTW history",
  input: { hint: "[question]" },
  source: "builtin",
};

export function withBtwCommand(commands) {
  if (commands.some((command) => command.name === BTW_COMMAND.name)) return commands;
  let at = commands.findIndex((command) => command.source !== "builtin");
  if (at === -1) at = commands.length;
  return commands.slice(0, at).concat([BTW_COMMAND], commands.slice(at));
}

/**
 * The menu's rows for a trigger: `{key, kind: "command"|"file"|"directory", label, detail}`; at most 50 commands.
 * `found` is the folder's search answer for a mention (`[{path, kind}]`).
 */
export function menuRows(trigger, commands, found) {
  if (trigger === null) return [];
  if (trigger.kind === "command") {
    return matchCommands(commands ?? [], trigger.query)
      .slice(0, 50)
      .map((command) => ({ key: `/${command.name}`, kind: "command", label: `/${command.name}`, detail: command.description ?? "" }));
  }
  return (found ?? []).map((candidate) => ({
    key: candidate.path,
    kind: candidate.kind,
    label: candidate.kind === "directory" ? `${candidate.path}/` : candidate.path,
    detail: "",
  }));
}

/**
 * The box once a row is taken: a command as `/name ` (its argument follows), a file as its mention, a folder as its
 * mention that keeps the menu open in it. `{text, caret, mention}`, `mention` the file's mention for a kept chip.
 */
export function takeRow(text, trigger, row) {
  if (row.kind === "command") return replaceTrigger(text, trigger, `${row.label} `);
  if (row.kind === "directory") return replaceTrigger(text, trigger, folderMention(`${row.key}/`));
  const mention = mentionText(row.key);
  const put = replaceTrigger(text, trigger, mention);
  return { text: put.text, caret: put.caret, mention: mention.trim() };
}

/** The menu's heading, and what it says with no row: as the web's (`useComposerMenu`). */
export function menuWords(trigger, commands, searching) {
  if (trigger.kind === "command") {
    return { label: "omp's commands", empty: commands === null ? "Reading omp's commands…" : "No command matches." };
  }
  return { label: "Files to mention", empty: searching ? "Searching the folder…" : "No file matches." };
}
