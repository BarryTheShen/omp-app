/**
 * Text that comes back to the message box (an edited message, or messages omp's queue gave back), put in front of what
 * the box holds. Text the box holds already, as whole paragraphs, is not put in a second time.
 */
export function withRestored(restored: readonly string[], current: string): string {
  const held = `\n\n${current}\n\n`;
  const fresh = restored.filter((part) => !held.includes(`\n\n${part}\n\n`));
  return [...fresh, current].filter((part) => part.trim() !== "").join("\n\n");
}

/**
 * What stays in the box once its text was sent, asked or queued: what was typed after it while it went (the box's text
 * then starts with it), else the box as it is when it was changed meanwhile, else nothing.
 */
export const afterSend = (now: string, sent: string): string =>
  now === sent ? "" : now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
