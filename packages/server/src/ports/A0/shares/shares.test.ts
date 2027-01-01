import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FolderPath, ListeningService, Share, SharesList, ThreadId } from "@omp-app/contracts";
import { removeTree } from "../../../modules/A1/fs/remove-tree";
import type { PortHandlerContext } from "../../../registry/ports";
import {
  BRIEF_KNOWN_MS,
  BRIEF_MS,
  createSharesRuntime,
  END_AFTER_MS,
  SHARE_AFTER_MS,
  type SharesPortContext,
  type SharesRuntime,
} from "./shares";

const T1 = "thread-one" as ThreadId;
const T2 = "thread-two" as ThreadId;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function upstream(): number {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("hello") });
  cleanups.push(() => server.stop(true));
  if (server.port === undefined) throw new Error("no port");
  return server.port;
}

const service = (port: number, extra: Partial<ListeningService> = {}): ListeningService => ({
  port,
  address: "127.0.0.1",
  program: "vite",
  command: "vite",
  startedAt: 1,
  threadId: null,
  neverShare: false,
  ...extra,
});

/**
 * Ports the system hands out at random, for these tests: by default a range none of the tests' own servers get, so
 * their ports count as picked unless a test names another range. Below every system's own range for them (Linux hands
 * them out of 32768–60999, Windows and macOS of 49152–65535): 61000–61999 lay inside the latter, and a Windows run whose
 * server got a port there failed the shares tests.
 */
const ELSEWHERE = { low: 2_000, high: 2_999 };

/** A runtime over a listed set of services, a phone that is paired, the events it published, and its clock. */
function runtime(
  listed: { services: ListeningService[] },
  clock = { at: 1_000_000 },
  extra: Pick<
    SharesPortContext,
    "stats" | "randomPorts" | "settingsFile" | "keptFile" | "home"
  > = {},
) {
  let removed: ((deviceId: string) => void) | null = null;
  const events: { stream: string; payload: unknown }[] = [];
  let version = 0;
  let lastSeen = "";
  const shares: SharesRuntime = createSharesRuntime({
    pairing: {
      store: {
        list: () => [{ id: "d1", name: "Phone", kind: "browser", pairedAt: 0, lastSeenAt: 0 }],
        onRemoved: (listener: (deviceId: string) => void) => {
          removed = listener;
          return () => undefined;
        },
      },
      connections: { deviceOf: (connection: string) => (connection === "c-phone" ? "d1" : null) },
    } as never,
    publish: (stream, payload) => events.push({ stream, payload }),
    chats: () => [],
    appPort: () => undefined,
    address: () => "127.0.0.1",
    pollMs: 1_000_000_000,
    now: () => clock.at,
    readServices: async () => listed.services,
    signature: async () => {
      const now = JSON.stringify(listed.services);
      if (now !== lastSeen) {
        lastSeen = now;
        version += 1;
      }
      return String(version);
    },
    randomPorts: ELSEWHERE,
    ...extra,
  });
  cleanups.push(() => shares.stop());
  const call = (method: string, args: unknown, connectionId = "c-phone") =>
    (
      shares.registration.handlers as Record<string, (a: unknown, c: PortHandlerContext) => unknown>
    )[method]?.(args, { connectionId } as PortHandlerContext);
  return { shares, events, call, remove: (deviceId: string) => removed?.(deviceId) };
}

/** Follows a share's one-time address as a browser does: the cookie it gives. */
async function enter(url: string): Promise<{ cookie: string; location: string | null }> {
  const entered = await fetch(url, { redirect: "manual" });
  expect(entered.status).toBe(303);
  return {
    cookie: (entered.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "",
    location: entered.headers.get("location"),
  };
}

describe("shares (#2788)", () => {
  test("a service is shared when asked, and opens on the device that asked through a one-time address", async () => {
    const port = upstream();
    const { call } = runtime({ services: [service(port)] });
    const share = (await call("share", { port })) as Share;
    expect(share.automatic).toBe(false);
    const { url } = (await call("open", { id: share.id })) as { url: string };
    const { cookie } = await enter(url);
    const shown = await fetch(share.url, { headers: { cookie } });
    expect(await shown.text()).toBe("hello");
    const list = (await call("list", {})) as SharesList;
    expect(list.shares.map((entry) => entry.openedBy)).toEqual([["Phone"]]);
  });

  test("a start of the server keeps the open shares, at their addresses, for the devices signed in to them", async () => {
    const folder = await mkdtemp(join(tmpdir(), "shares-kept-"));
    cleanups.push(() => removeTree(folder));
    await writeFile(join(folder, "page.html"), "a page");
    const [asked, other, chats] = [upstream(), upstream(), upstream()];
    const mine = service(chats, { threadId: T1 });
    const keptFile = join(folder, "shares.json");
    const clock = { at: 1_000_000 };
    const before = runtime({ services: [service(asked), service(other), mine] }, clock, {
      keptFile,
    });
    const share = (await before.call("share", { port: asked })) as Share;
    const gone = (await before.call("share", { port: other })) as Share;
    const page = (await before.call("sharePage", { folder, path: "page.html" })) as Share;
    const { url } = (await before.call("open", { id: share.id })) as { url: string };
    const { cookie } = await enter(url);
    // The chat's own, shared by itself and stopped by hand.
    await before.shares.poll();
    clock.at += SHARE_AFTER_MS;
    await before.shares.poll();
    const own = ((await before.call("list", {})) as SharesList).shares.find(
      ({ automatic }) => automatic,
    );
    await before.call("stop", { id: own?.id });
    const text = () => readFile(keptFile, "utf8").catch(() => "");
    while (!(await text()).includes(`"${chats}:1"`)) await Bun.sleep(5);
    before.shares.stop();
    expect(await text()).not.toContain(cookie.split("=")[1] ?? "no cookie");

    // The other's port belongs to another process by now.
    clock.at += 60_000;
    const after = runtime(
      { services: [service(asked), service(other, { startedAt: 2 }), mine] },
      clock,
      { keptFile },
    );
    const { shares } = (await after.call("list", {})) as SharesList;
    expect(shares.map(({ id, url }) => ({ id, url }))).toEqual(
      [share, page].map(({ id, url }) => ({ id, url })),
    );
    expect(shares[0]?.openedBy).toEqual(["Phone"]);
    expect(gone.id).not.toBe(shares[1]?.id);
    const read = (address: string, headers = {}) => fetch(address, { headers });
    expect(await (await read(share.url, { cookie })).text()).toBe("hello");
    expect((await read(page.url, { cookie })).status).toBe(403);
    await after.shares.poll();
    clock.at += SHARE_AFTER_MS;
    await after.shares.poll();
    expect(((await after.call("list", {})) as SharesList).shares).toHaveLength(2);
    after.remove("d1");
    expect((await read(share.url, { cookie })).status).toBe(403);
  });

  test("omp's statistics page is started when first asked and shared as a service of its own (#2836 D6)", async () => {
    const port = upstream();
    const { call } = runtime(
      { services: [service(port, { program: "omp", command: "omp stats" })] },
      undefined,
      { stats: { start: async () => port } },
    );
    const share = (await call("shareStats", {})) as Share;
    expect(share).toMatchObject({ kind: "service", port, automatic: false, threadId: null });
    // Asked again, the same share.
    expect(((await call("shareStats", {})) as Share).id).toBe(share.id);
    const { url } = (await call("open", { id: share.id })) as { url: string };
    const { cookie } = await enter(url);
    expect(await (await fetch(share.url, { headers: { cookie } })).text()).toBe("hello");
  });

  test("a server that does not run the statistics page, or whose page did not start, says so", async () => {
    const { call } = runtime({ services: [] });
    await expect(Promise.resolve(call("shareStats", {}))).rejects.toMatchObject({
      appError: {
        code: "unavailable",
        message: "omp's statistics page is not available on this server.",
      },
    });
    const broken = runtime({ services: [] }, undefined, {
      stats: { start: () => Promise.reject(new Error("Could not start omp's statistics page.")) },
    });
    await expect(Promise.resolve(broken.call("shareStats", {}))).rejects.toMatchObject({
      appError: { code: "unavailable", message: "Could not start omp's statistics page." },
    });
  });

  test("a service on the never-share list, or one not listening, is not shared", async () => {
    const port = upstream();
    const { call } = runtime({
      services: [service(port, { program: "syncthing", neverShare: true })],
    });
    await expect(Promise.resolve(call("share", { port }))).rejects.toMatchObject({
      appError: { code: "permission" },
    });
    await expect(Promise.resolve(call("share", { port: port + 1 }))).rejects.toMatchObject({
      appError: { code: "not_found" },
    });
  });

  test("a service a chat starts on a port someone picked is shared by itself once it has listened 5 s, and the chat told; stopped by hand, it stays unshared", async () => {
    const port = upstream();
    const listed = { services: [service(port, { threadId: T1 })] };
    const clock = { at: 1_000_000 };
    const { shares, events, call } = runtime(listed, clock);
    const told = () =>
      events.find((event) => event.stream === "A0.shares/sharedForChat")?.payload as
        | { threadId: ThreadId; share: Share }
        | undefined;
    await shares.poll();
    expect(told()).toBeUndefined();
    clock.at += SHARE_AFTER_MS;
    await shares.poll();
    expect(told()?.threadId).toBe(T1);
    expect(told()?.share.automatic).toBe(true);
    await call("stop", { id: told()?.share.id });
    listed.services = [service(port, { threadId: T1, command: "vite --again" })];
    clock.at += SHARE_AFTER_MS;
    await shares.poll();
    expect(((await call("list", {})) as SharesList).shares).toEqual([]);
  });

  test("with sharing by itself turned off, a chat's service is only listed; the setting is kept and read at the next start", async () => {
    const folder = await mkdtemp(join(tmpdir(), "omp-app-shares-"));
    cleanups.push(() => removeTree(folder));
    const settingsFile = join(folder, "shares-settings.json");
    const port = upstream();
    const listed = { services: [service(port, { threadId: T1 })] };
    const clock = { at: 1_000_000 };
    const first = runtime(listed, clock, { settingsFile });
    expect(await first.call("settings", {})).toEqual({ autoShare: true });
    expect(await first.call("setSettings", { autoShare: false })).toEqual({ autoShare: false });
    await first.shares.poll();
    clock.at += SHARE_AFTER_MS * 2;
    await first.shares.poll();
    expect(first.events.filter((event) => event.stream === "A0.shares/sharedForChat")).toEqual([]);
    expect(((await first.call("list", {})) as SharesList).shares).toEqual([]);
    // Shared by hand still.
    expect(((await first.call("share", { port })) as Share).automatic).toBe(false);
    // The next start reads it off; turned on again, the chat's service is shared by itself.
    const listedAgain = { services: [service(port, { threadId: T1, startedAt: 2 })] };
    const second = runtime(listedAgain, clock, { settingsFile });
    expect(await second.call("settings", {})).toEqual({ autoShare: false });
    await second.call("setSettings", { autoShare: true });
    await second.shares.poll();
    clock.at += SHARE_AFTER_MS;
    await second.shares.poll();
    expect(
      second.events.filter((event) => event.stream === "A0.shares/sharedForChat"),
    ).toHaveLength(1);
  });

  test("a chat's service on a port handed out at random, or a debugger's, is only listed: never shared by itself, shared by hand", async () => {
    const port = upstream();
    const listed = {
      services: [service(port, { threadId: T1 }), service(9229, { threadId: T1, program: "node" })],
    };
    const clock = { at: 1_000_000 };
    const { shares, events, call } = runtime(listed, clock, {
      randomPorts: { low: port, high: port },
    });
    await shares.poll();
    clock.at += SHARE_AFTER_MS * 2;
    await shares.poll();
    expect(events.filter((event) => event.stream === "A0.shares/sharedForChat")).toEqual([]);
    expect(((await call("list", {})) as SharesList).shares).toEqual([]);
    const share = (await call("share", { port })) as Share;
    expect(share).toMatchObject({ kind: "service", port, automatic: false });
  });

  test("a service that comes and goes every 2 s is never shared (#2836)", async () => {
    const port = upstream();
    const listed: { services: ListeningService[] } = { services: [] };
    const clock = { at: 1_000_000 };
    const { shares, events } = runtime(listed, clock);
    for (let start = 1; start <= 10; start += 1) {
      listed.services = [service(port, { threadId: T1, startedAt: start })];
      await shares.poll();
      clock.at += 2_000;
      listed.services = [];
      await shares.poll();
      clock.at += 2_000;
    }
    expect(events.filter((event) => event.stream === "A0.shares/sharedForChat")).toEqual([]);
  });

  /** The ports whose shares by themselves chats were told of, in order. */
  const toldPorts = (events: readonly { stream: string; payload: unknown }[]) =>
    events
      .filter((event) => event.stream === "A0.shares/sharedForChat")
      .map((event) => (event.payload as { share: Share }).share.port);

  test("a chat that tests servers of its own is told of three at most; the next is shared once it has listened 10 minutes", async () => {
    const clock = { at: 1_000_000 };
    const ports = [upstream(), upstream(), upstream(), upstream()];
    const first = ports.slice(0, 3);
    const listed = { services: ports.map((port) => service(port, { threadId: T1 })) };
    const { shares, events, call } = runtime(listed, clock);
    const later = async (ms: number) => {
      clock.at += ms;
      await shares.poll();
    };
    await shares.poll();
    await later(SHARE_AFTER_MS);
    expect(toldPorts(events)).toEqual(first);
    // The fourth is listed, and shared when asked.
    expect(((await call("share", { port: ports[3] })) as Share).automatic).toBe(false);

    listed.services = [];
    await later(60_000);
    await later(END_AFTER_MS);
    expect(((await call("list", {})) as SharesList).shares).toEqual([]);

    const [next, others] = [upstream(), upstream()];
    listed.services = [service(next, { threadId: T1 }), service(others, { threadId: T2 })];
    await shares.poll();
    await later(SHARE_AFTER_MS);
    expect(toldPorts(events)).toEqual([...first, others]);
    await later(BRIEF_MS - SHARE_AFTER_MS - 1);
    expect(toldPorts(events)).toEqual([...first, others]);
    await later(1);
    expect(toldPorts(events)).toEqual([...first, others, next]);

    // A day after the last of them the chat is as any other.
    listed.services = [];
    await later(BRIEF_KNOWN_MS);
    await later(END_AFTER_MS);
    const fresh = upstream();
    listed.services = [service(fresh, { threadId: T1 })];
    await shares.poll();
    await later(SHARE_AFTER_MS);
    expect(toldPorts(events)).toEqual([...first, others, next, fresh]);
  });

  test("a dev server started anew on its port again and again is shared each time", async () => {
    const clock = { at: 1_000_000 };
    const port = upstream();
    const listed: { services: ListeningService[] } = { services: [] };
    const { shares, events } = runtime(listed, clock);
    for (let start = 1; start <= 5; start += 1) {
      listed.services = [service(port, { threadId: T1, startedAt: start })];
      await shares.poll();
      clock.at += SHARE_AFTER_MS;
      await shares.poll();
      listed.services = [];
      await shares.poll();
      clock.at += END_AFTER_MS;
      await shares.poll();
    }
    expect(toldPorts(events)).toEqual([port, port, port, port, port]);
  });

  test("a share ends once its service has been gone 10 s; back before then, it stays (#2836)", async () => {
    const port = upstream();
    const listed = { services: [service(port)] };
    const clock = { at: 1_000_000 };
    const { shares, call } = runtime(listed, clock);
    const share = (await call("share", { port })) as Share;
    const kept = async () => ((await call("list", {})) as SharesList).shares.map((each) => each.id);
    listed.services = [];
    await shares.poll();
    clock.at += 4_000;
    await shares.poll();
    listed.services = [service(port)];
    await shares.poll();
    expect(await kept()).toEqual([share.id]);

    listed.services = [];
    await shares.poll();
    clock.at += END_AFTER_MS - 1;
    await shares.poll();
    expect(await kept()).toEqual([share.id]);
    clock.at += 1;
    await shares.poll();
    expect(await kept()).toEqual([]);
    await expect(fetch(share.url)).rejects.toThrow();
  });

  test("a share ends at once when a program that is never shared takes its port", async () => {
    const port = upstream();
    const listed = { services: [service(port)] };
    const { shares, call } = runtime(listed);
    const share = (await call("share", { port })) as Share;
    listed.services = [service(port, { startedAt: 2, neverShare: true })];
    await shares.poll();
    expect(((await call("list", {})) as SharesList).shares).toEqual([]);
    await expect(fetch(share.url)).rejects.toThrow();
  });

  test("a device removed from the paired devices loses its sessions", async () => {
    const port = upstream();
    const { call, remove } = runtime({ services: [service(port)] });
    const share = (await call("share", { port })) as Share;
    const { url } = (await call("open", { id: share.id })) as { url: string };
    const { cookie } = await enter(url);
    remove("d1");
    expect((await fetch(share.url, { headers: { cookie } })).status).toBe(403);
  });

  test("an HTML file opens as a page from its folder; no other file, and none outside the folder, also through a link", async () => {
    const folder = await mkdtemp(join(tmpdir(), "omp-app-share-"));
    const outside = await mkdtemp(join(tmpdir(), "omp-app-share-outside-"));
    cleanups.push(() => removeTree(folder));
    cleanups.push(() => removeTree(outside));
    await writeFile(join(folder, "guide.html"), "<p>guide</p>");
    await writeFile(join(folder, "notes.txt"), "notes");
    await mkdir(join(outside, "site"));
    await writeFile(join(outside, "site/index.html"), "<p>not this chat's</p>");
    await symlink(join(outside, "site"), join(folder, "linked"));
    const { call } = runtime({ services: [] });
    const share = (await call("sharePage", {
      folder: folder as FolderPath,
      path: "guide.html",
    })) as Share;
    const { url } = (await call("open", { id: share.id }, "c-other")) as { url: string };
    const { cookie, location } = await enter(url);
    expect(location).toBe("/guide.html");
    expect(await (await fetch(`${share.url}guide.html`, { headers: { cookie } })).text()).toBe(
      "<p>guide</p>",
    );
    await expect(
      Promise.resolve(call("sharePage", { folder: folder as FolderPath, path: "notes.txt" })),
    ).rejects.toMatchObject({ appError: { code: "invalid_args" } });
    await expect(
      Promise.resolve(call("sharePage", { folder: folder as FolderPath, path: "../x.html" })),
    ).rejects.toMatchObject({ appError: { code: "invalid_args" } });
    // A page can read what lies beside it: the whole home folder is too much.
    await mkdir(join(outside, "Downloads"));
    await writeFile(join(outside, "Downloads/report.html"), "<p>report</p>");
    await writeFile(join(outside, "mine.html"), "<p>mine</p>");
    const theirs = runtime({ services: [] }, undefined, { home: outside });
    for (const path of ["mine.html", "Downloads/report.html"])
      await expect(
        Promise.resolve(theirs.call("sharePage", { folder: outside as FolderPath, path })),
      ).rejects.toThrow("Put it in a folder of its own first");
    await theirs.call("sharePage", { folder: outside as FolderPath, path: "site/index.html" });
    // A folder link inside the chat's folder that points elsewhere would share that other folder.
    await expect(
      Promise.resolve(
        call("sharePage", { folder: folder as FolderPath, path: "linked/index.html" }),
      ),
    ).rejects.toMatchObject({ appError: { code: "invalid_args" } });
  });
});
