import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppPages } from "@omp-app/contracts";
import { appPagesOf } from "./ui-pages";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

test("lists every file of the build but source maps, each with its size and hash, named by its entry script; a new build is listed anew", async () => {
  const root = await mkdtemp(join(tmpdir(), "ui-pages-"));
  roots.push(root);
  await mkdir(join(root, "assets"));
  const index = '<script type="module" src="/assets/index-AbC_12.js"></script>';
  await writeFile(join(root, "index.html"), index);
  await writeFile(join(root, "assets", "index-AbC_12.js"), "console.log(1)");
  await writeFile(join(root, "assets", "index-AbC_12.js.map"), "{}");
  await writeFile(join(root, "icon.svg"), "<svg/>");

  const first = AppPages.parse(await appPagesOf(root));
  expect(first.build).toBe("/assets/index-AbC_12.js");
  expect(first.files).toEqual([
    { path: "assets/index-AbC_12.js", size: 14, sha256: sha256("console.log(1)") },
    { path: "icon.svg", size: 6, sha256: sha256("<svg/>") },
    { path: "index.html", size: index.length, sha256: sha256(index) },
  ]);

  // A UI-only deploy writes a new index.html (and new assets) under the same root.
  const next = '<script type="module" src="/assets/index-Next9.js"></script>';
  await writeFile(join(root, "index.html"), next);
  await writeFile(join(root, "assets", "index-Next9.js"), "console.log(2)");
  await utimes(join(root, "index.html"), new Date(), new Date(Date.now() + 5_000));
  const second = AppPages.parse(await appPagesOf(root));
  expect(second.build).toBe("/assets/index-Next9.js");
  expect(second.files.map((file) => file.path)).toContain("assets/index-Next9.js");
});

test("a folder with no build (no index.html, or no entry script) lists nothing", async () => {
  const root = await mkdtemp(join(tmpdir(), "ui-pages-"));
  roots.push(root);
  expect(await appPagesOf(root)).toBeNull();
  await writeFile(join(root, "index.html"), "<p>dev</p>");
  expect(await appPagesOf(root)).toBeNull();
});
