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
import { dirname, join, resolve } from "node:path";

/**
 * Of all files of the grammars. The library holds the checksum of everything else it fetches, but takes these from npm by
 * their versions alone. A new version of the library may bring others: look at what changed, then put the new sum here.
 */
const GRAMMARS = "b0a47ebf79e047b53f3372b2762e233c6684df74f737b27212bdb315a7ba0c88";

const app = resolve(import.meta.dir, "..");
const library = dirname(Bun.resolveSync("react-native-enriched-markdown/package.json", app));
// The postinstall reads which assets to fetch from the package.json files under the install's folder (`INIT_CWD`).
const done = spawnSync(process.execPath, ["postinstall.mjs"], {
  cwd: library,
  stdio: "inherit",
  env: { ...process.env, INIT_CWD: resolve(app, "../..") },
});
if (done.status !== 0) process.exit(done.status ?? 1);

const grammars = join(library, "cpp/highlight/vendor/grammars");
const sum = new Bun.CryptoHasher("sha256");
for (const file of [...new Bun.Glob("**/*").scanSync({ cwd: grammars, dot: true })].sort()) {
  sum.update(`${file}\n`);
  sum.update(await Bun.file(join(grammars, file)).bytes());
}
const found = sum.digest("hex");
if (found !== GRAMMARS) {
  console.error(`The grammars that colour code are not the ones known: ${found}, not ${GRAMMARS}.`);
  process.exit(1);
}
