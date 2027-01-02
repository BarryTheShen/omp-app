/** Control and direction characters, and every line break: a machine's text in a chat's notice is one plain line. */
const UNSHOWN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** A machine's or a chat's text inside other text: one line, at most 300 characters. */
export const oneLine = (text: string): string => text.replace(UNSHOWN, " ").trim().slice(0, 300);
