// What omp's worker of a browser tab loads as it starts. A chat has one for every page it opened, each with a JavaScript heap
// of its own, for as long as the page is open: 73 MB each when `tools/path-utils.ts` brought in the handlers of omp's own
// addresses, and with them 1,540 files, nearly the whole agent. The app's patch of omp loads those at their first use.
import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("a browser tab's worker loads its own part of omp, not the whole agent", async () => {
  const entry = Bun.resolveSync(
    "@oh-my-pi/pi-coding-agent/tools/browser/tab-worker-entry",
    import.meta.dir,
  );
  const { metafile } = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    metafile: true,
    external: ["*.node", "omp-legacy-pi-modules"],
  });
  // (One Bun names the files a file imports from here on, another from the root.)
  const files = new Map(
    Object.entries(metafile?.inputs ?? {}).map(([file, { imports }]) => [resolve(file), imports]),
  );
  const loaded = new Set([entry]);
  for (const file of loaded)
    for (const { path, kind } of files.get(file) ?? [])
      if (kind === "import-statement" && files.has(resolve(path))) loaded.add(resolve(path));
  expect(loaded.size).toBeGreaterThan(50);
  expect(loaded.size).toBeLessThan(400);
});
