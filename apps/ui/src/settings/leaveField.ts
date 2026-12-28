import { useLayoutEffect, useState } from "react";

/**
 * The field with the cursor is left, and saves what is typed in it: a tap on a button does not leave it on iOS. The
 * search saves nothing, and is still there for the next word.
 */
export function leaveField(): void {
  const field = document.activeElement;
  if (field instanceof HTMLTextAreaElement) field.blur();
  else if (field instanceof HTMLInputElement && field.type !== "search") field.blur();
}

/**
 * Whether a sheet whose fields save as they are left is still drawn: a step longer than it is `open`, in which its field
 * is left. React tells a field that goes off the page with the cursor in it of no blur, so what was typed was lost with a
 * sheet closed by its key or a step back.
 */
export function useLeftFirst(open: boolean): boolean {
  const [drawn, setDrawn] = useState(open);
  useLayoutEffect(() => {
    if (open === drawn) return;
    if (!open) leaveField();
    setDrawn(open);
  }, [open, drawn]);
  return open || drawn;
}
