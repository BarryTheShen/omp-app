/**
 * What the app is called: the one place that says it. TypeScript takes the name from here; `scripts/rename.ts` writes it
 * to where none is read (desktop entries, manifests, pages, the native apps' files, the docs), and has to run after a
 * change here. What machines read keeps the names it has (services, packages, folders, storage keys, links): installed
 * apps and people's scripts go by them. Letters, digits, spaces and hyphens only in a name: it goes into files of a dozen
 * kinds as it stands (the script says so before it writes any).
 *
 * It imports nothing and is imported by itself (`@omp-app/contracts/brand`): the package's main way in brings zod along,
 * which the new desktop app's engine cannot run and a browser extension would carry for one word.
 */
export interface Brand {
  /** The app, as a sentence names it. A proper name: no article before it. */
  readonly name: string;
  /** For where a word has room: a tab's title, the name under an icon, a permission sentence. */
  readonly short: string;
  /** The command its package brings. `omp-app` runs as well, whatever stands here. */
  readonly command: string;
  /** The page readers are sent to. */
  readonly repository: string;
}

export const brand: Brand = {
  name: "Lantern Bay",
  short: "Lantern",
  command: "lantern-bay",
  repository: "https://github.com/BarryTheShen/lantern-bay",
};
