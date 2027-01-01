/** Names that are written small, also where a sentence begins. */
const SMALL = new Set(["omp", "pi", "git", "npm", "gh", "bun", "node", "curl", "ssh"]);

/** Whether a word is a path, a command's option, a variable or other code: it stays as it is written. */
const isCode = (word: string): boolean =>
  /[\\/_=()[\]{}<>$@#`*|~]|^-|\w[.:]\w|\d|[a-z][A-Z]/.test(word);

/**
 * A reason that came from elsewhere (a program, the system, a library), as a sentence of its own behind one of ours:
 * "Could not save the file. Permission denied."
 */
export function asSentence(reason: string): string {
  const text = reason.trim();
  const first = text.split(/\s/, 1)[0] ?? "";
  if (first === text && isCode(text)) return text;
  const name = first.replace(/(?:['\u2019]s)?[,:;.]*$/, "");
  const begun =
    SMALL.has(name) || isCode(name) ? text : text.charAt(0).toUpperCase() + text.slice(1);
  return /[\p{L}\p{N})\]"'`\u201d\u2019%]$/u.test(begun) &&
    !/[.!?\u2026]["'\u201d\u2019)]$/.test(begun)
    ? `${begun}.`
    : begun;
}
