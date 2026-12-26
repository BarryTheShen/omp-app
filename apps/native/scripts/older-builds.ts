/**
 * The app files that lack a native part this code has, and run it all the same: the code looks for the part before it
 * loads anything of it. `publish-update.ts` gives them their updates too, by their runtime version. One goes from here
 * once nobody runs it, or with the first native part the code cannot do without.
 */
export const OLDER_BUILDS: ReadonlyMap<string, string> = new Map([
  ["7d32953648b3df1a85c1d9a92fd9655692b4ac65", "no camera and no hashing (`src/ScanScreen.tsx`)"],
  ["7d1050be0a382eb8dac6d1b6ffacd13762205c9d", "the widget keeps its last list after Forget"],
]);
