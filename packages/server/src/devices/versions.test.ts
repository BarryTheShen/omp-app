import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { DeviceVersions, newestDesktop } from "./versions";

const PHONE_BUILD = "7d32953648b3df1a85c1d9a92fd9655692b4ac65";
const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await removeTree(dir);
});

/** A server's folders: the page it serves, and the phone updates published. */
async function folders(page: string, updates: readonly string[] = []) {
  const dir = await mkdtemp(join(tmpdir(), "omp-versions-"));
  made.push(dir);
  await mkdir(join(dir, "ui"));
  await serve(dir, page);
  for (const update of updates) await mkdir(join(dir, "updates", update), { recursive: true });
  return dir;
}
const serve = (dir: string, page: string): Promise<void> =>
  writeFile(
    join(dir, "ui/index.html"),
    `<script type="module" crossorigin src="/assets/${page}"></script>`,
  );

/** What the store wrote, once it did: a save goes on behind the answers. */
async function saved(dir: string): Promise<{ devices: Record<string, unknown> }> {
  for (;;) {
    const text = await readFile(join(dir, "device-versions.json"), "utf8").catch(() => null);
    const kept = text === null ? null : JSON.parse(text);
    if (Object.keys(kept?.devices ?? {}).length > 0) return kept;
    await Bun.sleep(5);
  }
}

function versions(dir: string, release: string, desktop: unknown = [], now = () => 5_000) {
  return new DeviceVersions({
    file: join(dir, "device-versions.json"),
    release,
    uiRoot: join(dir, "ui"),
    updatesDir: join(dir, "updates"),
    // A connection is named after its device here; the launch link's has none.
    deviceOf: (connectionId) => (connectionId === "link" ? null : connectionId),
    fetch: async () => Response.json(desktop),
    now,
  });
}

test("a page runs the release its script came with, also after the server moved on, and a reload brings the newest", async () => {
  const dir = await folders("index-Old1.js");
  const first = versions(dir, "0.3.1");
  first.heard("laptop", "index-Old1.js");
  first.heard("link", "index-Old1.js");
  expect(await first.read()).toEqual([
    { deviceId: "laptop", at: 5_000, runs: "0.3.1", newer: null },
  ]);
  await saved(dir);

  await serve(dir, "index-New2.js");
  const second = versions(dir, "0.3.2", [], () => 6_000);
  second.heard("tablet", "index-New2.js");
  second.heard("old", "index-Before.js");
  expect(await second.read()).toEqual([
    {
      deviceId: "laptop",
      at: 5_000,
      runs: "0.3.1",
      newer: { edition: "0.3.2", by: "reload" },
    },
    { deviceId: "tablet", at: 6_000, runs: "0.3.2", newer: null },
    { deviceId: "old", at: 6_000, runs: null, newer: { edition: "0.3.2", by: "reload" } },
  ]);
});

test("the phone's app is behind an update published since, or a build it has not installed", async () => {
  const dir = await folders("index-A.js", [`${PHONE_BUILD}/1000`, `${PHONE_BUILD}/3000`]);
  const phones = versions(dir, "0.3.1");
  phones.heard("behind", "7d32953 1000");
  phones.heard("newest", "7d32953 3000");
  phones.heard("old build", "a6ec788 2000");
  const said = new Map((await phones.read()).map((each) => [each.deviceId, each]));
  expect(said.get("behind")).toMatchObject({ runs: 1000, newer: { edition: 3000, by: "reopen" } });
  expect(said.get("newest")).toMatchObject({ runs: 3000, newer: null });
  expect(said.get("old build")).toMatchObject({
    runs: 2000,
    newer: { edition: 3000, by: "install" },
  });
});

test("the desktop app is held against the newest release of its own list", async () => {
  const list = [
    { tag_name: "desktop-v0.2.99" },
    { tag_name: "desktop-v0.2.212" },
    { tag_name: "desktop-v0.2.300", draft: true },
    { tag_name: "nightly" },
  ];
  expect(newestDesktop(list)).toBe("0.2.212");
  expect(newestDesktop({ message: "rate limited" })).toBeNull();
  const apps = versions(await folders("index-A.js"), "0.3.1", list);
  apps.heard("behind", "0.2.202");
  apps.heard("newest", "0.2.212");
  // What a client without a version says.
  apps.heard("panel", "0.0.0");
  expect(await apps.read()).toEqual([
    {
      deviceId: "behind",
      at: 5_000,
      runs: "0.2.202",
      newer: { edition: "0.2.212", by: "update" },
    },
    { deviceId: "newest", at: 5_000, runs: "0.2.212", newer: null },
  ]);
});

test("a removed device is forgotten, and a file that cannot be read starts anew", async () => {
  const dir = await folders("index-A.js");
  const file = join(dir, "device-versions.json");
  await writeFile(file, "{ cut");
  const devices = versions(dir, "0.3.1");
  devices.heard("one", "index-A.js");
  devices.heard("two", "index-A.js");
  devices.forget("one");
  expect((await devices.read()).map((each) => each.deviceId)).toEqual(["two"]);
  expect(Object.keys((await saved(dir)).devices)).toEqual(["two"]);
});
