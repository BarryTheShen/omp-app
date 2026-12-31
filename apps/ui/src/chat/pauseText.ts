/**
 * A typed `/pause`: what was typed after it, null for any other text. omp's own takes no words and drops them; here they
 * stay in the box, for the message they were meant to be.
 */
export function afterPause(typed: string): string | null {
  const said = /^\/pause(?:\s+|$)/.exec(typed.trim());
  return said === null ? null : typed.trim().slice(said[0].length);
}
