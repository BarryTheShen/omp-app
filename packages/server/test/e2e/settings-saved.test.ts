import { afterAll, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cfgRetryFallbackChains } from "@oh-my-pi/pi-coding-agent/session/settings";
import { withFileLock } from "@oh-my-pi/pi-utils/file-lock";
import { parse } from "yaml";
import { realTest } from "./sdk-chat-host-harness";

/**
 * How omp saves its settings, as `patches/@oh-my-pi%2Fpi-coding-agent` has it. A chat reads its settings' file again a
 * moment after each save. A change made just then was put back to what stood in the file, and that was saved: of two
 * models given in quick succession, the second was gone.
 */
const root = await mkdtemp(join(tmpdir(), "omp-app-settings-saved-"));
afterAll(() => rm(root, { recursive: true, force: true }));

realTest("a setting changed while the one before it is being saved is saved as well", async () => {
  const file = join(root, "config.yml");
  await Bun.write(file, "retry:\n  maxRetries: 3\n");
  const settings = await Settings.loadIsolated({ cwd: root, agentDir: root });
  cfgRetryFallbackChains.setEntry(settings, "smol", ["fake/small"]);

  // Another chat has the file, so the save that comes first with a reading waits.
  const other = Promise.withResolvers<void>();
  const held = withFileLock(file, () => other.promise);
  const reading = settings.reloadFromDisk();
  await Bun.sleep(20);
  cfgRetryFallbackChains.setEntry(settings, "default", ["fake/large"]);
  // Until its own save, 100 ms after the change, stands behind the first.
  await Bun.sleep(200);
  other.resolve();
  await Promise.all([held, reading]);

  const both = { smol: ["fake/small"], default: ["fake/large"] };
  expect(cfgRetryFallbackChains.get(settings)).toEqual(both);
  await settings.flush();
  expect(parse(await Bun.file(file).text()).retry).toEqual({ maxRetries: 3, fallbackChains: both });
});
