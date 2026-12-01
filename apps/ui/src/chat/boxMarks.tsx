import type { ReactNode } from "react";
import type { BoxToken } from "./boxTokens";

/**
 * A message box's text with each reference (`boxTokens.ts`) marked: drawn behind the box's own text, letters clear, so
 * each reference (a picture's `[Image #N, WxH]`, a secret's placeholder, a mention) shows as a chip where it stands. A
 * last empty line still takes its line, as in the box. The chat's message box and Workbench's boxes draw it alike.
 */
export function marked(text: string, marks: readonly BoxToken[]): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.start > at) out.push(text.slice(at, mark.start));
    out.push(
      <mark
        key={mark.start}
        className="rounded-[4px] bg-[color-mix(in_oklch,var(--accent)_22%,transparent)] text-transparent shadow-[0_0_0_2px_color-mix(in_oklch,var(--accent)_22%,transparent)] [box-decoration-break:clone]"
      >
        {text.slice(mark.start, mark.end)}
      </mark>,
    );
    at = mark.end;
  }
  out.push(text.slice(at));
  if (text.endsWith("\n")) out.push(" ");
  return out;
}
