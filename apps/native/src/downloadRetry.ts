/**
 * An update's download that the link broke off is tried again at once (`bundleUpdates.ts`): files already fetched are
 * kept, so each try fetches only what is left. A phone on a cross-border link stopped at 99% try after try, its one big
 * file dropped by a stall each time ("Asset download response was empty", 2026-12-20).
 */

/** How many times a download the link broke off is tried in a row. */
export const DOWNLOAD_TRIES = 5;

/** A file that stalled until it was dropped (Expo's "Failed to load all assets" around it), or the link lost. */
const BROKEN_OFF =
  /response was empty|failed to load all assets|network connection was lost|request timed out/i;

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** `fetch`, again while the link breaks it off, up to `DOWNLOAD_TRIES` times; any other failure stands at once. */
export async function againWhileBrokenOff<T>(fetch: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await fetch();
    } catch (failure) {
      if (tries >= DOWNLOAD_TRIES || !BROKEN_OFF.test(say(failure))) throw failure;
    }
  }
}
