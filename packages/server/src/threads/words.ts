/**
 * Someone's words inside what a chat is told. A thread's notices are as binding as a message of the person's, and
 * `thread_read` says who wrote each entry: a title or an entry's text must not read as a line of either.
 */

/** A thread's or a chat's title: in quotes it cannot leave, with no line of its own. */
export const titled = (title: string): string => JSON.stringify(title);

/** An entry's words, each line set in under its head: only the app's own lines begin at the margin. */
export const setIn = (text: string): string =>
  text
    .split(/\r\n?|\n|\u2028|\u2029/)
    .map((line) => (line === "" ? "" : `  ${line}`))
    .join("\n");

/** Words that go on in one of the app's lines: whatever begins a line of its own in them is set in. */
export const goingOn = (text: string): string => setIn(text).trimStart();
