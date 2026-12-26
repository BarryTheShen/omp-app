/**
 * The markdown library's native assets, which its own postinstall downloads: the math renderer (RaTeX: its prebuilt
 * XCFramework, Swift sources and KaTeX fonts, into its `ios/vendor`) and the tree-sitter grammars that colour code
 * blocks. Bun runs no dependency's postinstall here (`trustedDependencies` in the root `package.json` is empty; left out, a
 * list of Bun's own would run), and with math or code colours on (`"enriched-markdown"` in
 * package.json) the iOS build stops without them. Run after `bun install`, before `expo prebuild`:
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
