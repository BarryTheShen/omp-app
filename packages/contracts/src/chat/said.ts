/**
 * A word a chat's program says and the app only reads: those the app knows, and any other, which it shows as it is or
 * passes over. (A word the app says to the program has a closed list: `ThinkingLevel`, `QueueMode`, `TodoStatus`.)
 */
export type Said<Known extends string> = Known | (string & {});

/** The words of a `Said` that the app knows: for a table that has something to say of each. */
export type KnownWord<Word extends string> = Word extends string
  ? string extends Word
    ? never
    : Word
  : never;

/** What `table` has for a word, or `other` for one the app does not know. */
export function lookUp<Value>(
  table: Readonly<Record<string, Value>>,
  word: string,
  other: NoInfer<Value>,
): Value {
  return table[word] ?? other;
}
