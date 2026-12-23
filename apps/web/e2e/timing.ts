import type { Page } from "@playwright/test";

/**
 * How many frames the browser paints between the page's next click and the change that puts an element matching
 * `selector` in it: 0 when the click itself draws it, however slow the machine (a limit in milliseconds failed on a busy
 * one), many when the page waits for its code first. Start it before the click, await it after.
 */
export function framesAfterClick(page: Page, selector: string): Promise<number> {
  return page.evaluate(
    (wanted) =>
      new Promise<number>((resolve) => {
        let frames: number | undefined;
        addEventListener("click", () => (frames = 0), { capture: true, once: true });
        const count = (): void => {
          if (frames !== undefined) frames++;
          requestAnimationFrame(count);
        };
        requestAnimationFrame(count);
        const observer = new MutationObserver(() => {
          if (frames === undefined || document.querySelector(wanted) === null) return;
          observer.disconnect();
          resolve(frames);
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }),
    selector,
  );
}
