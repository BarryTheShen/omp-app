/**
 * The pages this server serves, listed for the iPhone app (#112), which carries pages of its own and takes the server's
 * when they differ: every file of the UI's build with its size and SHA-256, and the build's entry script, which names
 * it. Listed once per build (index.html changes with every build, also a UI-only deploy) and kept until it changes.
 */
import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { AppPages } from "@omp-app/contracts";

let kept: { readonly stamp: string; readonly pages: AppPages } | undefined;

/** The entry script a build's index.html loads (`/assets/index-….js`). */
const ENTRY = /\/assets\/index-[A-Za-z0-9_-]+\.js/;

async function filesUnder(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && !entry.name.endsWith(".map"))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

/** The build under `root`; null when it has no index.html or no entry script (a development server). */
export async function appPagesOf(root: string): Promise<AppPages | null> {
  const index = join(root, "index.html");
  const indexStat = await stat(index).catch(() => null);
  if (indexStat === null) return null;
  const stamp = `${root}\0${indexStat.mtimeMs}\0${indexStat.size}`;
  if (kept?.stamp === stamp) return kept.pages;
  const build = ENTRY.exec(await Bun.file(index).text())?.[0];
  if (build === undefined) return null;
  const files = await Promise.all(
    (await filesUnder(root)).map(async (path) => {
      const bytes = new Uint8Array(await Bun.file(join(root, path)).arrayBuffer());
      return {
        path,
        size: bytes.byteLength,
        sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
      };
    }),
  );
  const pages: AppPages = { build, files };
  kept = { stamp, pages };
  return pages;
}
