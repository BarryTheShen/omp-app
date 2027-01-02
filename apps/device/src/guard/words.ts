/**
 * The words the guard puts into its password dialogs, and what it does to text of others before it goes in: a chat's
 * name, a folder's name, what a session wrote. Each stays one plain line, so nobody else writes a line of a dialog.
 */

/**
 * Text of others as one line: control and direction characters, and every kind of line break, become spaces. Angle
 * brackets become ones that start no tag, as a desktop may show a dialog as HTML once it finds a tag in it.
 */
export const oneLine = (text: string): string =>
  text
    .replace(
      // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
      /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
      " ",
    )
    .replaceAll("<", "‹")
    .replaceAll(">", "›");

/** At most `most` characters, the end cut away with a visible mark. */
export const cutEnd = (text: string, most: number): string => {
  const letters = [...text];
  return letters.length <= most ? text : `${letters.slice(0, most - 1).join("")}…`;
};

/** At most `most` characters, the middle cut away with a visible mark: a path's or an address's end says which it is. */
export const cutMiddle = (text: string, most: number): string => {
  const letters = [...text];
  if (letters.length <= most) return text;
  const tail = Math.floor((most - 1) / 2);
  return `${letters.slice(0, most - 1 - tail).join("")}…${letters.slice(-tail).join("")}`;
};

/** "2 hours", "30 minutes", "1 hour 30 minutes". */
export function lengthText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours === 0 ? "" : `${hours} hour${hours === 1 ? "" : "s"}`;
  const m = rest === 0 ? "" : `${rest} minute${rest === 1 ? "" : "s"}`;
  return [h, m].filter((part) => part !== "").join(" ") || "0 minutes";
}

/** A time of this computer's clock: "16:20". */
export const clockText = (at: number): string =>
  new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
