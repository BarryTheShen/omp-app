/**
 * The markdown library's math renderer (RaTeX: its prebuilt XCFramework, Swift sources and KaTeX fonts), which the
 * library's own postinstall downloads into its `ios/vendor`. Bun runs no dependency's postinstall here, and with math on
 * (`"enriched-markdown".enableMath` in package.json) the iOS build stops without it. Run after `bun install`, before
 * `expo prebuild`:
 *
 *   bun apps/native/scripts/math-assets.ts
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";

const app = resolve(import.meta.dir, "..");
const library = dirname(Bun.resolveSync("react-native-enriched-markdown/package.json", app));
// The postinstall reads which assets to fetch from the package.json files under the install's folder (`INIT_CWD`).
const done = spawnSync(process.execPath, ["postinstall.mjs"], {
  cwd: library,
  stdio: "inherit",
  env: { ...process.env, INIT_CWD: resolve(app, "../..") },
});
process.exit(done.status ?? 1);
