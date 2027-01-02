/**
 * `text`'s first `most` letters, one less where the cut goes through an emoji. Only JavaScript can hold half of one: the
 * desktop app, Swift and Rust refuse the whole JSON text it stands in.
 */
export const firstLetters = (text: string, most: number): string =>
  text.slice(0, most).replace(/[\ud800-\udbff]$/, "");

/** `json` (as `JSON.stringify` writes it) without the halves of emoji, which it writes as `\ud83d`. */
export function jsonWithoutHalves(json: string): string {
  // Nearly no text has one, and this look costs next to nothing.
  if (!json.includes("\\ud")) return json;
  // After an even number of backslashes the last one is a letter of the text: code that names a half stays as it is.
  return json.replace(/\\+ud[89a-f][0-9a-f]{2}/g, (found) =>
    found.length % 2 === 0 ? found.slice(0, -6) : found,
  );
}
