/**
 * Prints omp's extension for the person's own browser as this program's omp installs it, for the server, which gives it
 * to the desktop app on the browser's computer (`BrowserExtension`).
 */
import { relayExtensionFiles } from "@oh-my-pi/pi-coding-agent/tools/browser/relay/extension-files";
import { VERSION } from "@oh-my-pi/pi-utils/dirs";
import type { BrowserExtension } from "@omp-app/contracts";

export async function printExtension(): Promise<void> {
  const files = await relayExtensionFiles(VERSION);
  const extension: BrowserExtension = {
    version: VERSION,
    files: Object.entries(files).map(([name, content]) => ({
      name,
      data: Buffer.from(content).toString("base64"),
    })),
  };
  await Bun.write(Bun.stdout, JSON.stringify(extension));
}
