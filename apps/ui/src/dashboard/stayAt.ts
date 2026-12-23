/** How long a jump holds its place while the page above it still fills. */
const HOLD_MS = 10_000;
/** What the reader does to move the page themselves. */
const MOVES = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

const holds = new WeakMap<HTMLElement, () => void>();

/**
 * Scrolls `part` to the top of `page`, and holds it there while the page still fills: its parts are read one by one, and
 * those above growing after the jump pushed it away (a press on Statistics ended at Rules). It ends once the reader moves
 * the page, with the next jump, or after a while.
 */
export function stayAt(page: HTMLElement, part: HTMLElement): void {
  holds.get(page)?.();
  const go = (): void => part.scrollIntoView({ block: "start", behavior: "smooth" });
  const content = page.firstElementChild;
  let height = page.scrollHeight;
  const filled = new ResizeObserver(() => {
    if (page.scrollHeight === height) return;
    height = page.scrollHeight;
    go();
  });
  const over = (): void => {
    filled.disconnect();
    clearTimeout(timer);
    for (const move of MOVES) page.removeEventListener(move, over);
    holds.delete(page);
  };
  const timer = setTimeout(over, HOLD_MS);
  for (const move of MOVES) page.addEventListener(move, over, { passive: true });
  holds.set(page, over);
  go();
  if (content !== null) filled.observe(content);
}
