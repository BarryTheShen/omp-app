/**
 * A person's own browser, for tests: a Chrome of its own with omp's extension, and omp's native host, which brings the
 * extension's connection to what listens on a port here (the app's relay, or a carrier). As a program, for the page tests:
 * `bun persons-browser.ts <folder> <port> <home>` says READY once the extension is in, and closes the browser as its
 * input ends. `home` is the app's: omp's relay there lets in only the extensions that stand in its list of installs.
 */
import { chmod, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { extensionIdForPath } from "@oh-my-pi/pi-coding-agent/tools/browser/relay/extension-files";
import { CHAT_HOST_BROWSER_ARG } from "@omp-app/contracts/chat-host/args";
import { CdpConnection } from "../../src/browser/cdp";
import { readExtension } from "../../src/browser/extension";
import { findChrome, ServerBrowser } from "../../src/browser/server-browser";

const CHAT_HOST = resolve(import.meta.dir, "../../src/chat-host/main.ts");

export interface PersonsBrowser {
  /** The person at it. */
  readonly person: CdpConnection;
  stop(): Promise<void>;
}

/** The Chrome there is for it on this computer. */
export const personsChrome = (): string | null => findChrome(process.env);

export async function startPersonsBrowser(
  folder: string,
  port: number,
  home = folder,
): Promise<PersonsBrowser> {
  // A Chrome that takes an extension from a folder.
  const wrapper = join(folder, "chrome");
  await Bun.write(
    wrapper,
    `#!/bin/sh\nexec ${personsChrome()} --enable-unsafe-extension-debugging "$@"\n`,
  );
  await chmod(wrapper, 0o755);
  const profileDir = join(folder, "profile");
  const browser = new ServerBrowser({
    chrome: wrapper,
    profileDir,
    downloadsDir: join(folder, "downloads"),
    port: 0,
    noSandbox: true,
  });
  const built = process.env.OMP_APP_CHAT_HOST_BIN;
  const program = built ? [built] : [process.execPath, CHAT_HOST];
  const extension = join(folder, "extension");
  const { version, files } = await readExtension(program);
  for (const { name, data } of files)
    await Bun.write(join(extension, name), Buffer.from(data, "base64"));
  await Bun.write(
    join(home, ".omp", "browser-relay", "installs.json"),
    JSON.stringify({ installs: [{ dir: extension, ompVersion: version, writtenAt: Date.now() }] }),
  );
  const host = join(folder, "host.sh");
  const command = [...program, CHAT_HOST_BROWSER_ARG, port].join(" ");
  await Bun.write(host, `#!/bin/sh\nexec ${command}\n`);
  await chmod(host, 0o755);
  const manifest = JSON.stringify({
    name: "sh.omp.browser",
    description: "omp",
    path: host,
    type: "stdio",
    allowed_origins: [`chrome-extension://${extensionIdForPath(extension)}/`],
  });
  // Chrome reads it from the profile's folder when that is not its usual one.
  const config = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  for (const at of [profileDir, join(config, "google-chrome"), join(config, "chromium")]) {
    const file = join(at, "NativeMessagingHosts", "sh.omp.browser.json");
    if (at !== profileDir && (await Bun.file(file).exists())) continue;
    await mkdir(join(at, "NativeMessagingHosts"), { recursive: true });
    await Bun.write(file, manifest);
  }
  await browser.start();
  const about = await fetch(`${browser.address()}/json/version`);
  const { webSocketDebuggerUrl } = (await about.json()) as { webSocketDebuggerUrl: string };
  const person = await CdpConnection.open(webSocketDebuggerUrl);
  await person.send("Extensions.loadUnpacked", { path: extension });
  return {
    person,
    stop: async () => {
      person.close();
      await browser.stop();
    },
  };
}

if (import.meta.main) {
  const [folder = "", port = "", home = ""] = process.argv.slice(2);
  const { stop } = await startPersonsBrowser(folder, Number(port), home);
  console.log("READY");
  for await (const _ of Bun.stdin.stream());
  await stop();
  process.exit(0);
}
