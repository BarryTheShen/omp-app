/**
 * The box with a recording's words put in at the caret, a space on either side where words touch (the web puts them
 * after the text, `withSpoken`; a phone's caret says where).
 */
export function spokenAt(
  text: string,
  caret: number,
  spoken: string,
): { readonly text: string; readonly caret: number } {
  const words = spoken.trim();
  if (words === "") return { text, caret };
  const at = Math.min(caret, text.length);
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before === "" || /\s$/.test(before) ? "" : " ";
  const tail = after === "" || /^\s/.test(after) ? "" : " ";
  return {
    text: `${before}${lead}${words}${tail}${after}`,
    caret: at + lead.length + words.length,
  };
}
