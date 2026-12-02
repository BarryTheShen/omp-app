import type { Locator } from "@playwright/test";
import { expect } from "./real-omp";

/**
 * Waits until the transcript's notices say `expected`. A notice longer than a line starts folded to its heading and
 * one line (`noticeFolds`), so each check opens every folded one first and reads the transcript's whole text.
 */
export async function expectInNotices(
  transcript: Locator,
  expected: string,
  timeout = 60_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        for (const folded of await transcript
          .locator('.tr-note-toggle[aria-expanded="false"]')
          .all())
          await folded.click().catch(() => undefined);
        return (await transcript.textContent()) ?? "";
      },
      { timeout },
    )
    .toContain(expected);
}
