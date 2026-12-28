/** For the tests of a component a person writes or presses in: they name `@vitest-environment jsdom` in their first line. */
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

/** Draws in a page of its own; `draw` draws anew, and `now` does something and waits for what comes of it. */
export async function testPage(drawn: ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const page = document.createElement("div");
  document.body.append(page);
  const root = createRoot(page);
  const now = (step: () => void): Promise<void> => act(async () => step());
  const draw = (next: ReactNode): Promise<void> => now(() => root.render(next));
  await draw(drawn);
  return { page, now, draw };
}

/** Types over what a field holds, as a person does: React hears of it. */
export function typeInto(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
  setter?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
