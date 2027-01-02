import { afterEach, expect, test } from "bun:test";
import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppUpdates } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { hasOthersChats } from "../../harness/newer-chat";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { AppUpdater, type AppUpdaterOptions, RELEASE_BEFORE_PI, RELEASE_KEY } from "./app-updates";

let dir: string | undefined;
afterEach(async () => {
  if (dir !== undefined) await removeTree(dir);
  dir = undefined;
});

const DEB = Buffer.from("the package of 0.3.1700");
const SUM = createHash("sha256").update(DEB).digest("hex");
const RELEASE = "https://github.com/BarryTheShen/omp-app/releases/download/v0.3.1700";
const KEYS = generateKeyPairSync("ed25519");
const publicHalf = (keys: { readonly publicKey: KeyObject }): string =>
  keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");

/** The checksums of 0.3.1700 with the signature beside them. */
function signed(sums: string, keys = KEYS): Record<string, string | Buffer> {
  return {
    [`${RELEASE}/SHA256SUMS`]: sums,
    [`${RELEASE}/SHA256SUMS.sig`]: sign(null, Buffer.from(sums), keys.privateKey),
  };
}

/** GitHub as the updater sees it: the newest release, and its files; counts the looks for the newest. */
function github(files: Record<string, string | Buffer> = {}) {
  const asked: string[] = [];
  const fetch = async (url: string): Promise<Response> => {
    asked.push(url);
    if (url.endsWith("/releases/latest")) {
      return Response.json({ tag_name: "v0.3.1700", published_at: "2026-11-20T20:00:00Z" });
    }
    const body = files[url];
    return body === undefined ? new Response("", { status: 404 }) : new Response(body);
  };
  return { asked, fetch };
}

/** The server's computer: what each command answers, and the commands run. */
function computer(answers: Record<string, { code: number; output: string }> = {}) {
  const ran: string[][] = [];
  const run = async (command: string, args: readonly string[]) => {
    ran.push([command, ...args]);
    return (
      answers[command] ??
      (command === "dpkg-query" ? { code: 0, output: "0.3.1684" } : { code: 0, output: "" })
    );
  };
  return { ran, run };
}

async function updater(overrides: Partial<AppUpdaterOptions> = {}) {
  dir ??= await mkdtemp(join(tmpdir(), "omp-app-updates-"));
  let now = Date.parse("2026-11-20T21:00:00Z");
  const options: AppUpdaterOptions = {
    dir: join(dir, "updates"),
    installed: "0.3.1684",
    releaseKey: publicHalf(KEYS),
    fetch: github().fetch,
    run: computer().run,
    cgroup: async () =>
      "0::/user.slice/user-1000.slice/user@1000.service/app.slice/omp-app.service\n",
    now: () => new Date(now),
    ...overrides,
  };
  return { updater: new AppUpdater(options), options, later: (ms: number) => (now += ms) };
}

test("the newest release is looked up at most hourly unless asked, and what the server shows fits the contract", async () => {
  const hub = github();
  const { updater: one, later } = await updater({ fetch: hub.fetch });
  const first = await one.read();
  expect(AppUpdates.parse(first)).toEqual(first);
  expect(first).toMatchObject({
    installed: "0.3.1684",
    latest: { version: "0.3.1700", at: "2026-11-20T20:00:00Z" },
    install: { possible: true },
    job: null,
    last: null,
  });
  await one.read();
  expect(hub.asked).toHaveLength(1);
  await one.read({ check: true });
  expect(hub.asked).toHaveLength(2);
  later(60 * 60_000);
  await one.read();
  expect(hub.asked).toHaveLength(3);
});

test("a failed look says why and keeps the server usable", async () => {
  const { updater: one } = await updater({ fetch: async () => new Response("", { status: 403 }) });
  expect(await one.read()).toMatchObject({
    latest: null,
    checkProblem: "Could not check for the latest version. GitHub returned 403.",
  });
});

test("it installs only as the installed package in the omp-app service, with sudo, and while omp's update is not under way", async () => {
  const refused = async (overrides: Partial<AppUpdaterOptions>) =>
    (await (await updater(overrides)).updater.read()).install;
  expect(await refused({ installed: "0.0.0-dev" })).toEqual({
    possible: false,
    reason: "This server is a development build and cannot update itself.",
  });
  expect(await refused({ cgroup: async () => "0::/user.slice/session-3.scope\n" })).toMatchObject({
    possible: false,
    reason: expect.stringContaining("does not run as the omp-app service"),
    command: expect.stringContaining("omp-app_0.3.1700_amd64.deb && sudo apt install"),
  });
  expect(
    await refused({ run: computer({ "dpkg-query": { code: 0, output: "0.3.1600" } }).run }),
  ).toMatchObject({
    possible: false,
    reason: "This server was not installed from the omp-app package.",
  });
  expect(
    await refused({ run: computer({ sudo: { code: 1, output: "a password is required" } }).run }),
  ).toMatchObject({
    possible: false,
    reason: expect.stringContaining("sudo without a password"),
  });
  const ompStatus = join(dir ?? "", "omp-update.json");
  await writeFile(ompStatus, JSON.stringify({ version: 1, pending: "omp 19.0.1" }));
  expect(await refused({ ompStatus })).toMatchObject({
    possible: false,
    reason: expect.stringContaining("An omp update is running or waiting (omp 19.0.1)"),
  });
});

test("Update downloads the package, checks it, keeps the way back, and hands the install to a unit outside the service", async () => {
  const hub = github({
    ...signed(`${SUM}  omp-app_0.3.1700_amd64.deb\n`),
    [`${RELEASE}/omp-app_0.3.1700_amd64.deb`]: DEB,
  });
  const machine = computer();
  const { updater: one, options } = await updater({ fetch: hub.fetch, run: machine.run });
  // An older download goes; the running release's folder stays for Go back.
  await mkdir(join(options.dir, "v0.3.1500"), { recursive: true });
  await mkdir(join(options.dir, "v0.3.1684"), { recursive: true });
  expect((await one.update("0.3.1700")).job).toMatchObject({
    version: "0.3.1700",
    step: "downloading",
  });
  await Bun.sleep(50);
  expect((await one.read()).job).toMatchObject({ version: "0.3.1700", step: "installing" });
  expect(await readFile(join(options.dir, "v0.3.1700", "omp-app_0.3.1700_amd64.deb"))).toEqual(DEB);
  expect((await readdir(options.dir)).sort()).toEqual(["last.json", "v0.3.1684", "v0.3.1700"]);
  expect(JSON.parse(await readFile(join(options.dir, "last.json"), "utf8"))).toMatchObject({
    from: "0.3.1684",
    to: "0.3.1700",
  });
  const unit = machine.ran.find((each) => each[0] === "systemd-run");
  expect(unit?.slice(0, 2)).toEqual(["systemd-run", "--user"]);
  expect(unit).toContain("--collect");
  expect(unit?.at(-4)).toBe(join(options.dir, "v0.3.1700", "omp-app_0.3.1700_amd64.deb"));
  expect(unit?.join(" ")).toContain("systemctl --user restart omp-app.service");
  // One at a time.
  await expect(one.update("0.3.1700")).rejects.toThrow(
    `${brand.name} 0.3.1700 is being installed already.`,
  );
});

test("a release that its key did not sign is never installed, nor is its package asked for", async () => {
  const sums = `${SUM}  omp-app_0.3.1700_amd64.deb\n`;
  const [good, other] = [signed(sums), signed(sums, generateKeyPairSync("ed25519"))];
  const cases = {
    "no signature": { [`${RELEASE}/SHA256SUMS`]: sums },
    "somebody else's": other,
    "other checksums than were signed": { ...good, [`${RELEASE}/SHA256SUMS`]: `${sums}x` },
    "a broken one": { ...good, [`${RELEASE}/SHA256SUMS.sig`]: "x" },
  };
  for (const [what, files] of Object.entries(cases)) {
    const hub = github({ ...files, [`${RELEASE}/omp-app_0.3.1700_amd64.deb`]: DEB });
    const machine = computer();
    const { updater: one } = await updater({ fetch: hub.fetch, run: machine.run });
    await one.update("0.3.1700");
    await Bun.sleep(50);
    expect({ what, job: (await one.read()).job }).toMatchObject({
      what,
      job: {
        step: "failed",
        detail: expect.stringContaining(`not signed with ${brand.name}'s key`),
      },
    });
    expect(hub.asked.some((url) => url.endsWith(".deb"))).toBe(false);
    expect(machine.ran.some((each) => each[0] === "systemd-run")).toBe(false);
  }
});

test("Go back installs the package kept from before the update, also of a release that was not signed", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-updates-"));
  const updates = join(dir, "updates");
  const kept = join(updates, "v0.3.1600", "omp-app_0.3.1600_amd64.deb");
  await mkdir(join(updates, "v0.3.1600"), { recursive: true });
  await writeFile(kept, "the package of 0.3.1600");
  await writeFile(
    join(updates, "last.json"),
    JSON.stringify({ version: 1, from: "0.3.1600", to: "0.3.1684", at: "2026-11-20T20:59:00Z" }),
  );
  const machine = computer();
  const { promise: settled, resolve } = Promise.withResolvers<readonly string[] | string>();
  const { updater: one } = await updater({
    run: async (command, args) => {
      if (command === "systemd-run") resolve(args);
      return await machine.run(command, args);
    },
    // Asked for anything, GitHub has no such file: the kept package is all there is.
    fetch: async (url) => {
      if (!url.endsWith("/releases/latest")) resolve(`asked for ${url}`);
      return new Response("", { status: 404 });
    },
  });
  await one.update("0.3.1600");
  expect(await settled).toContain(kept);
  expect((await one.read()).job).toMatchObject({ version: "0.3.1600", step: "installing" });
  expect(await readFile(kept, "utf8")).toBe("the package of 0.3.1600");
});

test("with a chat on pi, Go back stops at the release before pi's, and none from before it is installed", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-updates-"));
  const updates = join(dir, "updates");
  // The update passed the release before pi's by: this computer ran an older one until then.
  const [before, older] = ["0.3.1650", "0.3.1600"];
  await mkdir(join(updates, `v${older}`), { recursive: true });
  await writeFile(join(updates, `v${older}`, `omp-app_${older}_amd64.deb`), "the older package");
  const last = { from: older, to: "0.3.1684", at: "2026-11-20T20:59:00Z" };
  await writeFile(join(updates, "last.json"), JSON.stringify({ version: 1, ...last }));
  const release = RELEASE.replace("0.3.1700", before);
  const sums = `${SUM}  omp-app_${before}_amd64.deb\n`;
  const hub = github({
    [`${release}/SHA256SUMS`]: sums,
    [`${release}/SHA256SUMS.sig`]: sign(null, Buffer.from(sums), KEYS.privateKey),
    [`${release}/omp-app_${before}_amd64.deb`]: DEB,
  });
  const chats = join(dir, "chats");
  const machine = computer();
  const { promise: started, resolve } = Promise.withResolvers<readonly string[]>();
  const setting = {
    fetch: hub.fetch,
    run: async (command: string, args: readonly string[]) => {
      if (command === "systemd-run") resolve(args);
      return await machine.run(command, args);
    },
    beforePi: before,
    othersChats: () => hasOthersChats(chats),
  };
  const { updater: one } = await updater(setting);
  // A harness's folder without a chat holds nobody back.
  await mkdir(join(chats, "pi/sessions/-work"), { recursive: true });
  expect((await one.read()).last).toEqual(last);
  expect(await one.goesBackTo()).toBeNull();

  await writeFile(join(chats, "pi/sessions/-work/2026_a.jsonl"), "{}\n");
  const shown = await one.read();
  expect(AppUpdates.parse(shown).last).toEqual({ ...last, from: before });
  expect(await one.goesBackTo()).toEqual({
    to: before,
    why: expect.stringContaining(`stops at ${brand.name} ${before}`),
  });
  await expect(one.update(older)).rejects.toThrow("does not know the chats on pi");
  expect((await one.read()).job).toBeNull();
  await one.update(before);
  expect(await started).toContain(join(updates, `v${before}`, `omp-app_${before}_amd64.deb`));

  // One that ran the release before pi's, or a later one, goes back to what it ran.
  for (const from of [before, "0.3.1660"]) {
    await writeFile(join(updates, "last.json"), JSON.stringify({ version: 1, ...last, from }));
    const { updater: other } = await updater(setting);
    expect((await other.read()).last).toEqual({ ...last, from });
    expect(await other.goesBackTo()).toBeNull();
  }
  // While that release is not named, there is no going back at all over such chats, and forward as ever.
  const { beforePi: _, ...unnamed } = setting;
  if (RELEASE_BEFORE_PI === null) {
    const { updater: another } = await updater(unnamed);
    expect((await another.read()).last).toBeNull();
    await expect(another.update(before)).rejects.toThrow("does not know the chats on pi");
    expect((await another.update("0.3.1700")).job).toMatchObject({ version: "0.3.1700" });
  }
});

test("the old desktop app trusts the same key", async () => {
  const update = join(import.meta.dir, "../../../../../apps/desktop/src-tauri/src/update.rs");
  expect(await readFile(update, "utf8")).toContain(RELEASE_KEY);
});

test("a package that does not match the release's checksum is never installed", async () => {
  const hub = github({
    ...signed(`${"0".repeat(64)}  omp-app_0.3.1700_amd64.deb\n`),
    [`${RELEASE}/omp-app_0.3.1700_amd64.deb`]: DEB,
  });
  const machine = computer();
  const { updater: one } = await updater({ fetch: hub.fetch, run: machine.run });
  await one.update("0.3.1700");
  await Bun.sleep(50);
  expect((await one.read()).job).toMatchObject({
    step: "failed",
    detail: expect.stringContaining(
      "does not match the release's checksum, so it was not installed",
    ),
  });
  expect(machine.ran.some((each) => each[0] === "systemd-run")).toBe(false);
});

test("the package's bytes are counted as they arrive, for the progress bar", async () => {
  // The package comes in two halves; the second waits until the test lets it go.
  let release = (): void => undefined;
  const second = new Promise<void>((done) => {
    release = done;
  });
  const half = Math.floor(DEB.length / 2);
  const sums = signed(`${SUM}  omp-app_0.3.1700_amd64.deb\n`);
  const fetch = async (url: string): Promise<Response> => {
    const file = sums[url];
    if (file !== undefined) return new Response(file);
    if (url.endsWith("_amd64.deb")) {
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(new Uint8Array(DEB.subarray(0, half)));
          await second;
          controller.enqueue(new Uint8Array(DEB.subarray(half)));
          controller.close();
        },
      });
      return new Response(body, { headers: { "content-length": String(DEB.length) } });
    }
    return github().fetch(url);
  };
  const { updater: one } = await updater({ fetch });
  expect(one.progress()).toBeNull();
  await one.update("0.3.1700");
  // However long this computer takes for it.
  const comesTo = async (step: string, received: number): Promise<void> => {
    const at = () => one.progress();
    for (
      let time = 0;
      time < 400 && !(at()?.step === step && at()?.received === received);
      time += 1
    )
      await Bun.sleep(10);
  };
  await comesTo("downloading", half);
  expect(one.progress()).toEqual({
    version: "0.3.1700",
    step: "downloading",
    received: half,
    total: DEB.length,
  });
  release();
  await comesTo("installing", DEB.length);
  expect(one.progress()).toEqual({
    version: "0.3.1700",
    step: "installing",
    received: DEB.length,
    total: DEB.length,
  });
});

test("after the restart the server shows the update that brought it; an install that failed shows why", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-updates-"));
  const updates = join(dir, "updates");
  await mkdir(updates, { recursive: true });
  await writeFile(
    join(updates, "last.json"),
    JSON.stringify({ version: 1, from: "0.3.1600", to: "0.3.1684", at: "2026-11-20T20:59:00Z" }),
  );
  expect((await (await updater()).updater.read()).last).toEqual({
    from: "0.3.1600",
    to: "0.3.1684",
    at: "2026-11-20T20:59:00Z",
  });
  await writeFile(join(updates, "failed.json"), JSON.stringify({ version: 1, to: "0.3.1700" }));
  await writeFile(
    join(updates, "install-0.3.1700.log"),
    "Reading package lists...\nE: dpkg was interrupted\n",
  );
  expect((await (await updater()).updater.read()).job).toMatchObject({
    version: "0.3.1700",
    step: "failed",
    detail: expect.stringContaining("E: dpkg was interrupted"),
  });
});

test("an install the package system's lock held up says which process holds it and since when", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-updates-"));
  const updates = join(dir, "updates");
  await mkdir(updates, { recursive: true });
  await writeFile(join(updates, "failed.json"), JSON.stringify({ version: 1, to: "0.3.1700" }));
  await writeFile(
    join(updates, "install-0.3.1700.log"),
    // apt's own words with DPkg::Lock::Timeout (apt 3.2.1, 2026-12-08), the lock held by another process.
    "Waiting for cache lock: Could not get lock /var/lib/dpkg/lock-frontend. It is held by process 4242 (apt)...\nWaiting for cache lock: Could not get lock /var/lib/dpkg/lock-frontend. It is held by process 4242 (apt)...\nE: Unable to acquire the dpkg frontend lock (/var/lib/dpkg/lock-frontend), is another process using it?\n",
  );
  const held = computer({ ps: { code: 0, output: "Sun Dec  6 17:39:00 2026 apt upgrade\n" } });
  const job = (await (await updater({ run: held.run })).updater.read()).job;
  expect(held.ran).toContainEqual(["ps", "-o", "lstart=,args=", "-p", "4242"]);
  expect(job?.detail).toBe(
    "Another installation blocked the package system for the 10 minutes that the update waited. The command is `apt upgrade` (process 4242), running since Sun Dec 6 17:39:00 2026. If it no longer responds, end it with `sudo kill 4242`, then select Update again.",
  );
  const gone = computer({ ps: { code: 1, output: "" } });
  expect((await (await updater({ run: gone.run })).updater.read()).job?.detail).toBe(
    "Another installation blocked the package system for the 10 minutes that the update waited (process 4242). It has ended, so select Update again.",
  );
});

test("two presses at once install once; an update that cannot be installed leaves nothing under way", async () => {
  const hub = github({
    ...signed(`${SUM}  omp-app_0.3.1700_amd64.deb\n`),
    [`${RELEASE}/omp-app_0.3.1700_amd64.deb`]: DEB,
  });
  const machine = computer();
  // Looking at the installed package and at sudo takes a moment, as on a real computer.
  const installs = Promise.withResolvers<void>();
  const slow = async (command: string, args: readonly string[]) => {
    await Bun.sleep(10);
    if (command === "systemd-run") installs.resolve();
    return await machine.run(command, args);
  };
  const { updater: one } = await updater({ fetch: hub.fetch, run: slow });
  const pressed = await Promise.allSettled([one.update("0.3.1700"), one.update("0.3.1700")]);
  expect(pressed.map((each) => each.status)).toEqual(["fulfilled", "rejected"]);
  // However long this computer takes to have the package.
  await installs.promise;
  expect(machine.ran.filter((each) => each[0] === "systemd-run")).toHaveLength(1);

  const { updater: other } = await updater({
    fetch: hub.fetch,
    run: computer({ sudo: { code: 1, output: "a password is required" } }).run,
  });
  await expect(other.update("0.3.1700")).rejects.toThrow("sudo without a password");
  expect((await other.read()).job).toBeNull();
});

test("an install that ends without bringing the server back shows as failed, however long it took, and can be tried again", async () => {
  const hub = github({
    ...signed(`${SUM}  omp-app_0.3.1700_amd64.deb\n`),
    [`${RELEASE}/omp-app_0.3.1700_amd64.deb`]: DEB,
  });
  const machine = computer();
  let running = true;
  const { updater: one, options } = await updater({
    fetch: hub.fetch,
    lookMs: 5,
    run: async (command, args) =>
      command === "systemctl"
        ? { code: running ? 0 : 3, output: running ? "active" : "inactive" }
        : await machine.run(command, args),
  });
  await one.update("0.3.1700");
  await Bun.sleep(100);
  expect((await one.read()).job?.step).toBe("installing");
  await writeFile(join(options.dir, "install-0.3.1700.log"), "Setting up omp-app (0.3.1700) ...\n");
  running = false;
  await Bun.sleep(50);
  expect((await one.read()).job).toMatchObject({
    version: "0.3.1700",
    step: "failed",
    detail: expect.stringContaining("the server did not restart: Setting up omp-app (0.3.1700)"),
  });
  running = true;
  expect((await one.update("0.3.1700")).job?.step).toBe("downloading");
});

test("a GitHub that does not answer holds Settings for a moment only, and this computer is asked once in five minutes what it can install", async () => {
  const machine = computer();
  const { updater: one, later } = await updater({
    fetch: () => new Promise(() => undefined),
    run: machine.run,
  });
  const from = Date.now();
  expect(await one.read()).toMatchObject({ latest: null, install: { possible: true } });
  expect(Date.now() - from).toBeLessThan(5_000);
  const asked = () => machine.ran.filter((each) => each[0] === "sudo").length;
  await one.read();
  expect(asked()).toBe(1);
  later(5 * 60_000);
  await one.read();
  expect(asked()).toBe(2);
});
