/**
 * Device pairing through a running server: the `/pair/*` routes as a new device's page and `omp-app pair` call them, and
 * a paired device signing in on the WebSocket with its key's cookie, or a panel with its key in the socket's protocols.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import {
  AppFailure,
  DEVICE_COOKIE,
  PAIRING_PATHS,
  SOCKET_DEVICE_PROTOCOL_PREFIX,
  SOCKET_PROTOCOL,
  WORK_THREAD_HOOK_PATH,
} from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { type AppServer, createAppServer } from "../server";
import {
  createMachineNames,
  type DevicePairing,
  type MachineNamer,
  openDevicePairing,
} from "./index";

const DATA = join(import.meta.dir, "../../../../.data");
const FIXTURES = join(import.meta.dir, "..", "test-fixtures");
const REMOTE = { origin: "https://devbox.tail1234.ts.net", host: "devbox.tail1234.ts.net" };
const roots: string[] = [];
const apps: AppServer[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.stop();
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

async function serve(
  machineOf?: MachineNamer,
): Promise<{ app: AppServer; pairing: DevicePairing; origin: string }> {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "pairing-"));
  roots.push(root);
  const pairing = await openDevicePairing({ appDataDir: root });
  const app = createAppServer({
    port: 0,
    token: "launch-token",
    uiRoot: `${FIXTURES}/ui`,
    remote: REMOTE,
    devices: pairing,
    ...(machineOf === undefined ? {} : { machineOf }),
  });
  apps.push(app);
  return { app, pairing, origin: app.url };
}

/** A request from one of the app's pages: its own origin, or the Tailscale address through `tailscale serve`. */
function post(
  app: AppServer,
  path: string,
  body: unknown,
  from: "page" | "https" | "elsewhere" = "page",
  more: Record<string, string> = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json", ...more };
  if (from === "page") headers.origin = app.url;
  if (from === "https") {
    headers.origin = REMOTE.origin;
    headers.host = REMOTE.host;
  }
  if (from === "elsewhere") headers.origin = "https://evil.example";
  return fetch(`${app.url}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
}

/** The key a response's Set-Cookie gives, under the device cookie's plain or port-named name. */
const keyOf = (response: Response): string =>
  (response.headers.get("set-cookie") ?? "").match(
    new RegExp(`${DEVICE_COOKIE}(?:-\\d+)?=([^;]+)`),
  )?.[1] ?? "";

/**
 * Opens the WebSocket as a page would (its own origin, or the Tailscale address), and resolves with its welcome or its
 * close, and the protocol the server named back. `offered`: a panel's key in the socket's protocols; `protocols`: the
 * exact list offered instead; `device`: the key in the address, as a panel loaded before the key moved to the protocols
 * sends it.
 */
function connect(
  app: AppServer,
  options: {
    readonly key?: string;
    /** The whole Cookie header instead of `key`'s. */
    readonly cookie?: string;
    readonly token?: string;
    readonly device?: string;
    readonly offered?: string;
    readonly protocols?: readonly string[];
    readonly from?: "page" | "https";
  },
): Promise<{
  welcome: boolean;
  protocol: string;
  code?: number;
  reason?: string;
  socket: WebSocket;
}> {
  const headers: Record<string, string> =
    options.from === "https" ? { origin: REMOTE.origin, host: REMOTE.host } : { origin: app.url };
  if (options.key !== undefined) headers.cookie = `${DEVICE_COOKIE}=${options.key}`;
  if (options.cookie !== undefined) headers.cookie = options.cookie;
  const query = new URLSearchParams({
    ...(options.token === undefined ? {} : { token: options.token }),
    ...(options.device === undefined ? {} : { device: options.device }),
  }).toString();
  const url = `${app.url.replace("http", "ws")}/ws${query === "" ? "" : `?${query}`}`;
  const protocols =
    options.protocols ??
    (options.offered === undefined
      ? undefined
      : [SOCKET_PROTOCOL, `${SOCKET_DEVICE_PROTOCOL_PREFIX}${options.offered}`]);
  const socket = new WebSocket(url, {
    headers,
    ...(protocols === undefined ? {} : { protocols: [...protocols] }),
  });
  return new Promise((resolve) => {
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          type: "hello",
          protocols: ["omp-app/1"],
          client: { name: "test-client", version: "1.0.0" },
        }),
      );
    socket.onmessage = (event) => {
      if (String(event.data).includes('"welcome"'))
        resolve({ welcome: true, protocol: socket.protocol, socket });
    };
    socket.onclose = (event) =>
      resolve({
        welcome: false,
        protocol: socket.protocol,
        code: event.code,
        reason: event.reason,
        socket,
      });
  });
}

describe("device pairing on a running server", () => {
  test("a device asks, a paired device allows it, and it signs in with its key's cookie and nothing else", async () => {
    const { app, pairing } = await serve();
    const asked = await post(app, PAIRING_PATHS.ask, { name: "Laptop", kind: "browser" });
    expect(asked.status).toBe(200);
    const { requestId, code } = (await asked.json()) as { requestId: string; code: string };
    expect(code).toMatch(/^\d{6}$/);
    expect(await (await post(app, PAIRING_PATHS.claim, { requestId })).json()).toEqual({
      status: "waiting",
    });

    expect(pairing.desk.allow(pairing.desk.waiting()[0]?.id ?? "")).toBe(true);
    const claimed = await post(app, PAIRING_PATHS.claim, { requestId });
    const body = (await claimed.json()) as { status: string; deviceId: string };
    expect(body.status).toBe("paired");
    const cookie = claimed.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    // Plain HTTP on the loopback address: a Secure cookie would not be kept there.
    expect(cookie).not.toContain("Secure");

    const signedIn = await connect(app, { key: keyOf(claimed) });
    expect(signedIn.welcome).toBe(true);
    signedIn.socket.close();
    expect(pairing.connections.deviceOf("none")).toBeNull();

    const stranger = await connect(app, {});
    expect(stranger).toMatchObject({ welcome: false, code: 4401, reason: "not paired" });
    // The launch link still opens the app.
    const linked = await connect(app, { token: "launch-token" });
    expect(linked.welcome).toBe(true);
    linked.socket.close();
  });

  test("an answer lost on its way is given again: one device, one key, for an allowed request and for a code", async () => {
    const { app, pairing } = await serve();
    const asked = await post(app, PAIRING_PATHS.ask, { name: "Phone", kind: "browser" });
    const { requestId } = (await asked.json()) as { requestId: string };
    pairing.desk.allow(pairing.desk.waiting()[0]?.id ?? "");
    const claims = await Promise.all([
      post(app, PAIRING_PATHS.claim, { requestId }),
      post(app, PAIRING_PATHS.claim, { requestId }),
    ]);
    expect(keyOf(claims[0])).toBe(keyOf(claims[1]));
    expect(pairing.store.list()).toHaveLength(1);

    const { code } = pairing.desk.newCode();
    const entry = { code, entryId: "ab".repeat(16), name: "Laptop", kind: "browser" };
    const first = await post(app, PAIRING_PATHS.code, entry);
    const second = await post(app, PAIRING_PATHS.code, entry);
    expect(keyOf(first)).toBe(keyOf(second));
    // Another page that has seen the code gets nothing with it.
    const other = await post(app, PAIRING_PATHS.code, { ...entry, entryId: "cd".repeat(16) });
    expect(await other.json()).toEqual({ status: "expired" });
    expect(pairing.store.list()).toHaveLength(2);
  });

  test("over HTTPS the key's cookie is Secure", async () => {
    const { app, pairing } = await serve();
    const { requestId } = (await (
      await post(app, PAIRING_PATHS.ask, { name: "iPhone", kind: "home-screen-app" }, "https")
    ).json()) as { requestId: string };
    pairing.desk.allow(pairing.desk.waiting()[0]?.id ?? "");
    const claimed = await post(app, PAIRING_PATHS.claim, { requestId }, "https");
    expect(claimed.headers.get("set-cookie") ?? "").toContain("Secure");
  });

  test("a panel whose host keeps its key gets it in the answer, and signs in with it in the socket's protocols, which the server names back; others get none", async () => {
    const { app, pairing } = await serve();
    const asked = (await (
      await post(app, PAIRING_PATHS.ask, { name: "Zen panel", kind: "browser" }, "https")
    ).json()) as { requestId: string };
    pairing.desk.allow(pairing.desk.waiting()[0]?.id ?? "");
    const claimed = (await (
      await post(app, PAIRING_PATHS.claim, { requestId: asked.requestId, keep: "host" }, "https")
    ).json()) as { status: string; key?: string };
    expect(claimed.status).toBe("paired");
    expect(claimed.key).toMatch(/.{20,}/);

    // Through the Tailscale address, where the launch link opens nothing: the key alone signs the panel in, and the
    // server names the app's protocol back, which the browser requires of a socket that offered protocols.
    const signedIn = await connect(app, { offered: claimed.key ?? "", from: "https" });
    expect(signedIn).toMatchObject({ welcome: true, protocol: SOCKET_PROTOCOL });
    signedIn.socket.close();
    // A panel loaded before the key moved to the protocols sends it in the address; nothing is named back to it.
    const before = await connect(app, { device: claimed.key ?? "", from: "https" });
    expect(before).toMatchObject({ welcome: true, protocol: "" });
    before.socket.close();
    const wrong = await connect(app, { offered: "not-a-key", from: "https" });
    expect(wrong).toMatchObject({ welcome: false, code: 4401, reason: "not paired" });
    // A stale cookie hides no valid key after it.
    const stale = await connect(app, {
      key: "s".repeat(43),
      offered: claimed.key ?? "",
      from: "https",
    });
    expect(stale).toMatchObject({ welcome: true, protocol: SOCKET_PROTOCOL });
    stale.socket.close();
    // A socket that offers protocols but not the app's is refused before it opens: the server never names the key's
    // protocol back.
    const foreign = await connect(app, {
      protocols: [`${SOCKET_DEVICE_PROTOCOL_PREFIX}${claimed.key ?? ""}`],
      from: "https",
    });
    expect(foreign).toMatchObject({ welcome: false, protocol: "" });

    // A one-time code with no `keep`: the key goes as the cookie only.
    const { code } = pairing.desk.newCode();
    const entered = (await (
      await post(app, PAIRING_PATHS.code, { code, name: "Phone", kind: "browser" }, "https")
    ).json()) as { status: string; deviceId?: string; key?: string };
    expect(entered).toEqual({ status: "paired", deviceId: expect.any(String) });
  });

  test("a one-time code pairs once; a turned-down request and a wrong code pair nothing", async () => {
    const { app, pairing } = await serve();
    const { code } = pairing.desk.newCode();
    const entered = await post(app, PAIRING_PATHS.code, {
      code,
      name: "iPhone",
      kind: "home-screen-app",
    });
    expect(((await entered.json()) as { status: string }).status).toBe("paired");
    expect(keyOf(entered)).not.toBe("");
    const again = await post(app, PAIRING_PATHS.code, { code, name: "Other", kind: "browser" });
    expect(await again.json()).toEqual({ status: "expired" });
    expect(again.headers.get("set-cookie")).toBeNull();

    const { requestId } = (await (
      await post(app, PAIRING_PATHS.ask, { name: "Tablet", kind: "browser" })
    ).json()) as { requestId: string };
    pairing.desk.deny(pairing.desk.waiting()[0]?.id ?? "");
    const denied = await post(app, PAIRING_PATHS.claim, { requestId });
    expect(await denied.json()).toEqual({ status: "denied" });
    expect(pairing.store.list().map((device) => device.name)).toEqual(["iPhone"]);
  });

  test("the key of a computer that only lends its browser opens no app", async () => {
    const { app, pairing } = await serve();
    const paired = async (kind: string) => {
      const { code } = pairing.desk.newCode();
      return keyOf(await post(app, PAIRING_PATHS.code, { code, name: kind, kind }));
    };
    const relay = await paired("browser-relay");
    expect(await connect(app, { key: relay })).toMatchObject({ welcome: false, code: 4403 });
    // A page that holds another device's key too is that device.
    const { socket, welcome } = await connect(app, { key: await paired("browser") });
    expect(welcome).toBe(true);
    socket.close();
  });

  test("a stranger's requests and wrong codes keep no other device from pairing", async () => {
    const { app, pairing } = await serve();
    const { code } = pairing.desk.newCode();
    const stranger = { "x-forwarded-for": "2.2.2.2, 1.1.1.1" };
    const owner = { "x-forwarded-for": "3.3.3.3" };
    const ask = (more: Record<string, string>) =>
      post(app, PAIRING_PATHS.ask, { name: "Phone", kind: "browser" }, "https", more);
    for (let n = 0; n < 9; n += 1) {
      // What stands before the address the proxy added is the client's own word: no way round the count.
      await ask({ "x-forwarded-for": `9.9.9.${n}, 1.1.1.1` });
      await post(
        app,
        PAIRING_PATHS.code,
        { code: "AAAA-AAAA", name: "x", kind: "browser" },
        "https",
        {
          ...stranger,
        },
      );
    }
    expect(pairing.desk.waiting()).toHaveLength(3);
    expect((await ask(stranger)).status).toBe(429);
    expect((await ask(owner)).status).toBe(200);
    const entered = await post(
      app,
      PAIRING_PATHS.code,
      { code, name: "Phone", kind: "browser" },
      "https",
      owner,
    );
    expect(await entered.json()).toMatchObject({ status: "paired" });
  });

  test("a request says where it comes from as the server sees it, whatever the device calls itself", async () => {
    const { app, pairing } = await serve(
      createMachineNames({ whois: async () => "my-laptop", hostname: () => "devbox" }),
    );
    const ask = (from: "page" | "https", more: Record<string, string>) =>
      post(app, PAIRING_PATHS.ask, { name: "iPhone", kind: "browser" }, from, more);
    await ask("page", {});
    await ask("https", { "x-forwarded-for": "100.64.1.2" });
    // An address of the asker's own before the one the proxy added changes nothing.
    await ask("https", { "x-forwarded-for": "100.64.1.2, 203.0.113.9" });
    // At the app's address, but through nothing that says for whom.
    await ask("https", {});
    const waiting = pairing.desk.waiting();
    expect(pairing.desk.askedFrom()).toEqual([
      { id: waiting[0]?.id ?? "", place: "here", machine: "devbox" },
      { id: waiting[1]?.id ?? "", place: "tailnet", machine: "my-laptop" },
      { id: waiting[2]?.id ?? "", place: "outside", machine: null },
      { id: waiting[3]?.id ?? "", place: "unknown", machine: null },
    ]);
    // An older app's list of requests stays as it was: it refuses anything new in one.
    expect(Object.keys(waiting[1] ?? {})).not.toContain("place");
    pairing.desk.deny(waiting[0]?.id ?? "");
    expect(pairing.desk.askedFrom()).toHaveLength(3);
  });

  test("a removed device is disconnected at once and refused afterwards", async () => {
    const { app, pairing } = await serve();
    const { code } = pairing.desk.newCode();
    const entered = await post(app, PAIRING_PATHS.code, {
      code,
      name: "Lost phone",
      kind: "browser",
    });
    const { deviceId } = (await entered.json()) as { deviceId: string };
    const key = keyOf(entered);
    const open = await connect(app, { key });
    expect(open.welcome).toBe(true);
    const closed = new Promise<{ code: number; reason: string }>((resolve) => {
      open.socket.onclose = (event) => resolve({ code: event.code, reason: event.reason });
    });
    expect(await pairing.store.remove(deviceId)).toBe(true);
    expect(await closed).toEqual({ code: 4401, reason: "not paired" });
    expect(await connect(app, { key })).toMatchObject({ welcome: false, code: 4401 });
  });

  test("a removed device has no way back left: not the code it made, nor the request it allowed", async () => {
    const { app, pairing } = await serve();
    const lost = await pairing.store.add("Lost phone", "browser", {});
    const asked = (await (
      await post(app, PAIRING_PATHS.ask, { name: "Its helper", kind: "browser" })
    ).json()) as { requestId: string };
    const waiting = (await (
      await post(app, PAIRING_PATHS.ask, { name: "My tablet", kind: "browser" })
    ).json()) as { requestId: string };
    const helper = pairing.desk.waiting().find(({ name }) => name === "Its helper");
    expect(pairing.desk.allow(helper?.id ?? "")).toBe(true);
    const { code } = pairing.desk.newCode();

    expect(await pairing.store.remove(lost.device.id)).toBe(true);
    const entered = await post(app, PAIRING_PATHS.code, { code, name: "Again", kind: "browser" });
    expect(await entered.json()).toEqual({ status: "expired" });
    const claimed = await post(app, PAIRING_PATHS.claim, { requestId: asked.requestId });
    expect(await claimed.json()).toEqual({ status: "expired" });
    expect(pairing.store.list()).toEqual([]);
    // Someone who has not been answered yet still waits for the person.
    const still = await post(app, PAIRING_PATHS.claim, { requestId: waiting.requestId });
    expect(await still.json()).toEqual({ status: "waiting" });
  });

  test("the launch link signs in on this computer only: a page at the Tailscale address pairs", async () => {
    const { app, pairing } = await serve();
    const linked = await connect(app, { token: "launch-token" });
    expect(linked.welcome).toBe(true);
    linked.socket.close();
    expect(await connect(app, { token: "launch-token", from: "https" })).toMatchObject({
      welcome: false,
      code: 4401,
      reason: "not paired",
    });

    // Paired, the page there is its device, whatever old token it still sends: removing it closes the page.
    const { code } = pairing.desk.newCode();
    const entered = await post(
      app,
      PAIRING_PATHS.code,
      { code, name: "iPhone", kind: "home-screen-app" },
      "https",
    );
    const { deviceId } = (await entered.json()) as { deviceId: string };
    const open = await connect(app, { key: keyOf(entered), token: "launch-token", from: "https" });
    expect(open.welcome).toBe(true);
    const closed = new Promise<number>((resolve) => {
      open.socket.onclose = (event) => resolve(event.code);
    });
    expect(await pairing.store.remove(deviceId)).toBe(true);
    expect(await closed).toBe(4401);
  });

  test("the routes take only the app's own pages, and the server's own routes only the launch token from this computer", async () => {
    const { app } = await serve();
    expect(
      (await post(app, PAIRING_PATHS.ask, { name: "X", kind: "browser" }, "elsewhere")).status,
    ).toBe(403);
    expect((await fetch(`${app.url}${PAIRING_PATHS.newCode}`, { method: "POST" })).status).toBe(
      401,
    );
    const bearer = { authorization: "Bearer launch-token" };
    expect(
      (
        await fetch(`${app.url}${PAIRING_PATHS.newCode}`, {
          method: "POST",
          headers: { ...bearer, origin: app.url },
        })
      ).status,
    ).toBe(403);
    const made = await fetch(`${app.url}${PAIRING_PATHS.newCode}`, {
      method: "POST",
      headers: bearer,
    });
    expect(await made.json()).toMatchObject({
      code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/),
      address: REMOTE.origin,
    });
    const listed = await fetch(`${app.url}${PAIRING_PATHS.devices}`, { headers: bearer });
    expect(await listed.json()).toEqual({ devices: [], requests: [] });
  });

  test("a job's word to a thread (omp-app thread) is taken only with the launch token from this computer, never from a page", async () => {
    const told: unknown[] = [];
    const app = createAppServer({
      port: 0,
      token: "launch-token",
      uiRoot: `${FIXTURES}/ui`,
      commandHooks: new Map([
        [
          WORK_THREAD_HOOK_PATH,
          async (args) => {
            told.push(args);
            if ((args as { id?: string }).id === "gone")
              throw new AppFailure({
                code: "not_found",
                message: "no thread gone",
                retryable: false,
              });
            return { id: "mx1", state: "closed" };
          },
        ],
      ]),
    });
    apps.push(app);
    const send = (headers: Record<string, string>, body: unknown = { id: "mx1", close: true }) =>
      fetch(`${app.url}${WORK_THREAD_HOOK_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const bearer = { authorization: "Bearer launch-token" };
    expect((await send({})).status).toBe(401);
    expect((await send({ authorization: "Bearer guess" })).status).toBe(401);
    expect((await send({ ...bearer, origin: app.url })).status).toBe(403);
    expect(told).toEqual([]);
    const done = await send(bearer);
    expect([done.status, await done.json()]).toEqual([200, { id: "mx1", state: "closed" }]);
    const gone = await send(bearer, { id: "gone", close: true });
    expect([gone.status, await gone.json()]).toEqual([404, { error: "no thread gone" }]);
  });

  test("the machine route names the computer a page is on, to the app's own pages and by POST only", async () => {
    const { app } = await serve(
      createMachineNames({
        whois: async (ip) => (ip === "100.64.1.2" ? "my-phone" : undefined),
        hostname: () => "my-laptop",
      }),
    );
    // A page on the server's computer: no proxy marked it, so the server's own name.
    const here = await post(app, PAIRING_PATHS.machine, undefined);
    expect(here.status).toBe(200);
    expect(await here.json()).toEqual({ machine: "my-laptop" });
    // A page through Tailscale Serve: the address it added to the request names the computer, after any the page sent.
    const there = await post(app, PAIRING_PATHS.machine, undefined, "https", {
      "x-forwarded-for": "10.0.0.1, 100.64.1.2",
    });
    expect(await there.json()).toEqual({ machine: "my-phone" });
    const unknown = await post(app, PAIRING_PATHS.machine, undefined, "https", {
      "x-forwarded-for": "198.51.100.7",
    });
    expect(await unknown.json()).toEqual({ machine: null });

    // Only the app's own pages ask, and only by POST.
    expect((await post(app, PAIRING_PATHS.machine, undefined, "elsewhere")).status).toBe(403);
    expect((await fetch(`${app.url}${PAIRING_PATHS.machine}`, { method: "POST" })).status).toBe(
      403,
    );
    const got = await fetch(`${app.url}${PAIRING_PATHS.machine}`, {
      headers: { origin: app.url },
    });
    expect(got.status).toBe(405);
  });

  test("without a way to name computers, the machine route answers null", async () => {
    const { app } = await serve();
    const answer = await post(app, PAIRING_PATHS.machine, undefined);
    expect(await answer.json()).toEqual({ machine: null });
  });

  test("a request from a panel is listed with its frame and the app that paired before; a device keeps its frame; a frame that is no origin is refused", async () => {
    const { app, pairing } = await serve();
    const ORIGIN = "moz-extension://1a2b3c4d-0000-4000-8000-000000000001";
    const ask = (body: Record<string, unknown>) =>
      post(app, PAIRING_PATHS.ask, { kind: "browser", ...body });
    const last = () => pairing.desk.waiting().at(-1);

    const first = await ask({ name: "Panel", framed: true, framedBy: ORIGIN });
    expect(first.status).toBe(200);
    expect(last()).toMatchObject({
      name: "Panel",
      framed: true,
      framedBy: ORIGIN,
      framedBefore: null,
    });
    pairing.desk.allow(last()?.id ?? "");
    const { requestId } = (await first.json()) as { requestId: string };
    const claimed = await post(app, PAIRING_PATHS.claim, { requestId, keep: "host" });
    expect(((await claimed.json()) as { status: string }).status).toBe("paired");
    expect(pairing.store.list()).toMatchObject([{ name: "Panel", framed: true, framedBy: ORIGIN }]);

    // The same app asks again: the person is told which device it paired as.
    await ask({ name: "Panel again", framed: true, framedBy: ORIGIN });
    expect(last()).toMatchObject({ name: "Panel again", framedBefore: "Panel" });

    // A frame that did not say whose it is, and an origin alone, which is a frame too.
    await ask({ name: "Unnamed", framed: true });
    const unnamed = last();
    expect(unnamed).toMatchObject({ name: "Unnamed", framed: true });
    expect(unnamed).not.toHaveProperty("framedBy");
    expect(unnamed).not.toHaveProperty("framedBefore");
    await ask({ name: "Only an origin", framedBy: ORIGIN });
    expect(last()).toMatchObject({ name: "Only an origin", framed: true, framedBy: ORIGIN });

    // A one-time code keeps the frame with the device too.
    const { code } = pairing.desk.newCode();
    await post(app, PAIRING_PATHS.code, {
      code,
      name: "Coded panel",
      kind: "browser",
      framed: true,
      framedBy: ORIGIN,
    });
    expect(pairing.store.list().at(-1)).toMatchObject({
      name: "Coded panel",
      framed: true,
      framedBy: ORIGIN,
    });

    // Only an origin of a kind the app can name, within 200 characters, is taken.
    for (const bad of [
      "",
      "null",
      "javascript:alert(1)",
      "ftp://host",
      "https://host/path",
      "https://a b",
      `https://${"a".repeat(200)}`,
    ]) {
      expect((await ask({ name: "Bad", framedBy: bad })).status).toBe(400);
    }
    expect(pairing.desk.waiting().map((row) => row.name)).toEqual([
      "Panel again",
      "Unnamed",
      "Only an origin",
    ]);
  });

  test("the page a paired device loads sets its key's cookie again; another page's load sets none", async () => {
    const { app, pairing } = await serve();
    const { code } = pairing.desk.newCode();
    const key = keyOf(
      await post(app, PAIRING_PATHS.code, { code, name: "Laptop", kind: "browser" }),
    );
    const page = await fetch(`${app.url}/`, { headers: { cookie: `${DEVICE_COOKIE}=${key}` } });
    expect(page.status).toBe(200);
    expect(page.headers.get("set-cookie") ?? "").toContain(
      `${DEVICE_COOKIE}-${new URL(app.url).port}=${key}`,
    );
    const other = await fetch(`${app.url}/`);
    expect(other.headers.get("set-cookie")).toBeNull();
  });

  test("another server on the same host keeps its own pairing: the cookie is named for this server's port", async () => {
    const { app, pairing } = await serve();
    const { code } = pairing.desk.newCode();
    const paired = await post(app, PAIRING_PATHS.code, { code, name: "Laptop", kind: "browser" });
    const port = new URL(app.url).port;
    expect(paired.headers.get("set-cookie") ?? "").toContain(`${DEVICE_COOKIE}-${port}=`);
    const key = keyOf(paired);
    // The browser also holds other servers' cookies for this host: the plain name (an older server) and another port's.
    const other = "0".repeat(key.length);
    const both = `${DEVICE_COOKIE}=${other}; ${DEVICE_COOKIE}-1=${other}; ${DEVICE_COOKIE}-${port}=${key}`;
    expect((await connect(app, { cookie: both })).welcome).toBe(true);
    // A browser paired before the cookie was named for its port: its plain cookie still works, and the page renames it.
    expect((await connect(app, { cookie: `${DEVICE_COOKIE}=${key}` })).welcome).toBe(true);
    const page = await fetch(`${app.url}/`, { headers: { cookie: `${DEVICE_COOKIE}=${key}` } });
    expect(page.headers.get("set-cookie") ?? "").toContain(`${DEVICE_COOKIE}-${port}=${key}`);
  });
});
