import { expect, test } from "bun:test";
import { mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFilesChangedAt } from "./set-up-at";

test("a change of omp's files or the folder's is seen, also of one put there with an old time", async () => {
  const root = await mkdtemp(join(tmpdir(), "omp-app-set-up-"));
  const [agentDir, folder] = [join(root, "agent"), join(root, "work")];
  await mkdir(agentDir);
  await mkdir(join(folder, ".omp"), { recursive: true });
  expect(await startFilesChangedAt(agentDir, folder)).toBe(0);

  let before = 0;
  for (const file of [join(agentDir, "models.yml"), join(folder, ".omp", "config.yml")]) {
    await writeFile(file, "");
    await utimes(file, 1, 1);
    const changed = await startFilesChangedAt(agentDir, folder);
    expect(changed).toBeGreaterThan(before);
    before = changed;
    await Bun.sleep(20);
  }
  // Another file there is none of them.
  await writeFile(join(folder, "notes.md"), "");
  expect(await startFilesChangedAt(agentDir, folder)).toBe(before);
});
