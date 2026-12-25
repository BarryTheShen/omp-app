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
  const folded = transcript.locator('.tr-note-toggle[aria-expanded="false"]');
  await expect
    .poll(
      async () => {
        // The first one each time: one opened is folded no more, and the next takes its place.
        for (let left = await folded.count(); left > 0; left -= 1)
          await folded
            .first()
            .click({ timeout: 2_000 })
            .catch(() => undefined);
        return (await transcript.textContent()) ?? "";
      },
      { timeout },
    )
    .toContain(expected);
}
