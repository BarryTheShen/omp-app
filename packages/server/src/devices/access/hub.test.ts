import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AccessActivity,
  type AccessCommand,
  accessChallengeSigningText,
  type ServerAccessFrame,
} from "@omp-app/contracts";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { createDeviceAccessPortRegistration } from "../../ports/A0/device-access";
import { ActivityLog } from "./activity";
import { AccessAsks } from "./asks";
import { runDeviceSsh } from "./device-ssh";
import { AccessHub } from "./hub";
import type { AccessLink } from "./link";
import { listenAccessProxy } from "./proxy";
import type { DeviceAccess } from "./routes";
import { SshFiles } from "./ssh-files";
import { AccessStore } from "./store";

const ORIGIN = "https://app.example";
const HOST_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl";
const SCOPE = "de11be95-12a0-4621-92fb-7bab31384bfe";

let folder: string | null = null;
afterEach(async () => {
  if (folder !== null) await removeTree(folder);
  folder = null;
});

/**
 * A hub with one enrolled machine, its proxy socket listening, and a stand-in for the machine's side of the link, which
 * says that it knows jobs unless `knowsJobs` is false.
 */
async function setUp(knowsJobs = true) {
  folder = await mkdtemp(join(tmpdir(), "omp-app-access-"));
  const store = await AccessStore.open({ folder: join(folder, "data") });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const made = await store.enroll({
    alias: "laptop",
    identityKey: publicKey.export({ format: "jwk" }).x ?? "",
    hostKey: HOST_KEY,
  });
  if (made.status !== "enrolled") throw new Error(made.status);
  const files = new SshFiles(join(folder, "run"), ["/usr/bin/omp-app", "device-ssh"]);
  const activity = await ActivityLog.open(join(folder, "data", "activity"), [made.machine.id]);
  const heard: AccessActivity[] = [];
  const notices: [string, string][] = [];
  const news: [string, string][] = [];
  const asks: AccessAsks = await AccessAsks.open({
    folder: join(folder, "data"),
    machines: () => store.list(),
    threadOfScope: (scope) => (scope === SCOPE ? "thread-1" : null),
    chatName: async () => "Fix the build",
    endJob: (machineId, threadId) => hub.endJob(machineId, threadId),
    notify: (threadId, text) => notices.push([threadId, text]),
    news: (threadId, text) => news.push([threadId, text]),
    changed: (work) => hub.asksChanged(work),
  });
  const hub: AccessHub = await AccessHub.open({
    asks,
    notify: (threadId, text) => notices.push([threadId, text]),
    news: (threadId, text) => news.push([threadId, text]),
    store,
    activity,
    files,
    serverOrigin: ORIGIN,
    threadOfScope: (scope) => (scope === SCOPE ? "thread-1" : null),
    onMachinesChanged: () => undefined,
    onActivity: (each) => heard.push(each),
  });
  const socketPath = join(folder, "run", "proxy.sock");
  const stopProxy = await listenAccessProxy(socketPath, hub);
  const port = createDeviceAccessPortRegistration({
    access: { store, hub, asks, activity } as DeviceAccess,
    publish: () => undefined,
  });

  // The machine: answers the challenge, says it is on, and echoes every stream's bytes back.
  const toMachine: ServerAccessFrame[] = [];
  let link: AccessLink | null = null;
  const reply = (frame: unknown) => link?.receive(JSON.stringify(frame));
  link = hub.attach(
    (frame) => {
      toMachine.push(frame);
      if (frame.type === "challenge") {
        queueMicrotask(() =>
          reply({
            type: "auth",
            machineId: made.machine.id,
            signature: sign(
              null,
              Buffer.from(accessChallengeSigningText(made.machine.id, frame.nonce, ORIGIN)),
              privateKey,
            ).toString("base64url"),
          }),
        );
      }
      if (frame.type === "open")
        queueMicrotask(() => reply({ type: "opened", stream: frame.stream }));
      if (frame.type === "data") {
        queueMicrotask(() => {
          reply({
            type: "ack",
            stream: frame.stream,
            bytes: Buffer.from(frame.bytes, "base64").length,
          });
          reply({ type: "data", stream: frame.stream, bytes: frame.bytes });
          reply({ type: "close", stream: frame.stream });
        });
      }
    },
    () => undefined,
    knowsJobs,
  );
  await Bun.sleep(0);
  const turnOn = () =>
    reply({
      type: "state",
      state: { on: true, until: "2026-11-16T22:00:00Z", sessions: 0, sudoUntil: null },
      reviewPending: false,
      sessionKey: "session-key-for-this-turn-on",
    });
  const turnOff = () => reply({ type: "state", state: { on: false }, reviewPending: false });
  return {
    hub,
    asks,
    notices,
    news,
    machineId: made.machine.id,
    store,
    files,
    socketPath,
    toMachine,
    turnOn,
    turnOff,
    stopProxy,
    heard,
    reply,
    /** A page's call of the port. */
    call: async (method: string, args: object) =>
      (await port.handlers[method]?.(args as never, undefined as never)) as Record<string, unknown>,
  };
}

/** Runs the ProxyCommand as ssh would: `input` on its stdin; what it printed, and its exit code. */
async function deviceSsh(alias: string, socketPath: string, input: string) {
  const out: Uint8Array[] = [];
  const err: string[] = [];
  const code = await runDeviceSsh({
    alias,
    socketPath,
    stdin: new Response(input).body ?? new ReadableStream(),
    stdout: (bytes) => {
      out.push(bytes.slice());
    },
    stderr: (text) => err.push(text),
    cgroup: `0::/user.slice/user@1000.service/app.slice/omp-app-chat-${SCOPE}.scope\n`,
  });
  return { code, out: Buffer.concat(out).toString(), err: err.join("") };
}

describe("an agent's ssh through the app to a machine (#20)", () => {
  test("a machine being removed is forgotten when it asks over its link, as the panel's Remove does", async () => {
    const h = await setUp();
    try {
      expect(h.store.list().map((each) => each.alias)).toEqual(["laptop"]);
      h.reply({ type: "leave" });
      await Bun.sleep(20);
      expect(h.store.list()).toEqual([]);
    } finally {
      h.stopProxy();
    }
  });

  test("refused at once, with the reason, while the machine is off or unknown", async () => {
    const h = await setUp();
    expect(await deviceSsh("laptop", h.socketPath, "x")).toEqual({
      code: 255,
      out: "",
      // A chat is told the command that asks for the whole job.
      err: expect.stringMatching(
        /^laptop: agent access is off\. Ask .*: omp-app access ask laptop --for 1h --why .*--sudo 30m\)\n$/,
      ),
    });
    expect((await deviceSsh("nobody", h.socketPath, "x")).err).toBe(
      "nobody: no machine has that name\n",
    );
    h.stopProxy();
  });

  test("while on, ssh's bytes reach the machine on a stream tagged with the chat, and its answer comes back", async () => {
    const h = await setUp();
    h.turnOn();
    const result = await deviceSsh("laptop", h.socketPath, "SSH-2.0-test\r\n");
    expect(result).toEqual({ code: 0, out: "SSH-2.0-test\r\n", err: "" });
    expect(h.toMachine.find((frame) => frame.type === "open")).toEqual({
      type: "open",
      stream: 1,
      threadId: "thread-1",
    });
    h.stopProxy();
  });

  type Ask = Extract<AccessCommand, { action: "ask" }>;
  const ask = (fields: Partial<Ask> = {}): Ask => ({
    action: "ask",
    scope: SCOPE,
    computer: "laptop",
    minutes: 60,
    folders: [{ path: "~/app", write: true }],
    sudoMinutes: 30,
    why: "fix the build",
    ...fields,
  });
  const state = (fields: object = {}) => ({
    type: "state",
    state: {
      on: true,
      until: new Date(Date.now() + 3_600_000).toISOString(),
      sessions: 0,
      sudoUntil: null,
    },
    reviewPending: false,
    sessionKey: "session-key-for-this-turn-on",
    grants: [],
    ...fields,
  });

  test("a chat asks once for a whole job, is let in while it runs, is told of it, and ends it", async () => {
    const h = await setUp();
    expect(h.toMachine[0]).toMatchObject({ type: "challenge", knows: ["jobs"] });
    const asked = await h.asks.command(ask());
    expect(asked.exit).toBe(3);
    expect((await deviceSsh("laptop", h.socketPath, "x")).err).toContain("waits for its owner");
    // On for another chat: this one gets in no more than before, and the computer is not asked by itself.
    h.reply(state({ jobs: [] }));
    expect((await deviceSsh("laptop", h.socketPath, "x")).err).toContain("has no access");
    expect(h.toMachine.some((frame) => frame.type === "ask" || frame.type === "open")).toBe(false);
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const job = {
      threadId: "thread-1",
      until,
      sudoUntil: null,
      folders: [{ path: "/home/p/app", at: "/run/shared/app", write: true }],
    };
    h.reply(state({ jobs: [job] }));
    expect(h.notices).toHaveLength(1);
    expect((await deviceSsh("laptop", h.socketPath, "SSH-2.0-test\r\n")).out).toBe(
      "SSH-2.0-test\r\n",
    );
    await h.asks.command({ action: "done", scope: SCOPE, computer: "laptop" });
    expect(h.toMachine.at(-1)).toEqual({ type: "end-job", threadId: "thread-1" });
    h.reply(state({ jobs: [] }));
    expect((await deviceSsh("laptop", h.socketPath, "x")).err).toContain("omp-app access ask");
    expect(h.notices).toHaveLength(1);
    h.asks.stop();
    h.stopProxy();
  });

  test("a computer that takes phones is told of the requests that wait for it, whole and on each change; an older one is not", async () => {
    const h = await setUp();
    const told = () => h.toMachine.filter((frame) => frame.type === "asks");
    const off = { state: { on: false }, sessionKey: undefined, jobs: [] };
    try {
      h.reply(state(off));
      await h.asks.command(ask());
      expect(told()).toEqual([]);
      // Its state names phones: what waits already is told with it, and again only as it changes.
      h.reply(state({ ...off, phones: [] }));
      h.reply(state({ ...off, phones: [] }));
      const {
        machineId: _,
        alias: _alias,
        askedAt: _at,
        question: _question,
        ...shown
      } = h.asks.work().asks[0] ?? {};
      expect(told()).toEqual([{ type: "asks", asks: [shown as never] }]);
      await h.asks.command({ action: "withdraw", scope: SCOPE, computer: "laptop" });
      expect(told().at(-1)).toEqual({ type: "asks", asks: [] });
      expect(told()).toHaveLength(2);
    } finally {
      h.stopProxy();
    }
  });

  test("a phone's allowance goes to the computer with the chat and name of the request itself; an answered request goes nowhere", async () => {
    const h = await setUp();
    const phone = "phone-aaaaaaaaaaaaaaaa";
    const number = "n".repeat(43);
    const notes = { path: "/home/ada/notes", write: false };
    const signature = "s".repeat(86);
    const signed = { phone, number, minutes: 30, folders: [], shared: [notes], signature };
    try {
      const off = { state: { on: false }, sessionKey: undefined, jobs: [], phones: [] };
      h.reply(state(off));
      expect(h.asks.work().phones).toEqual([{ machineId: h.machineId, phones: [], shared: [] }]);
      h.reply(state({ ...off, shared: [notes] }));
      expect(h.asks.work().phones[0]?.shared).toEqual([notes]);
      // The guard answers each at once, as the computer would.
      const answers = (problem: string | null, fields: object = {}) =>
        queueMicrotask(() => {
          const last = h.toMachine.at(-1);
          if (last?.type !== "phone") throw new Error(String(last?.type));
          h.reply({ type: "phone-answer", n: last.n, problem, ...fields });
        });
      const added = h.call("phoneAdd", {
        machineId: h.machineId,
        phone,
        name: "iPhone",
        key: "k".repeat(43),
        proof: "p".repeat(43),
      });
      answers("the code is no longer valid");
      expect(await added).toEqual({ problem: "the code is no longer valid" });
      const numbered = h.call("phoneNumber", { machineId: h.machineId, phone });
      answers(null, { number });
      expect(await numbered).toEqual({ problem: null, number });

      await h.asks.command(ask());
      const id = h.asks.work().asks[0]?.id ?? "";
      const allowed = h.call("phoneAllow", { id, ...signed });
      answers(null);
      expect(await allowed).toEqual({ problem: null });
      expect(h.toMachine.at(-1)).toEqual({
        type: "phone",
        n: 3,
        ask: { op: "allow", ...signed, threadId: "thread-1", chat: "Fix the build" },
      });
      // The computer says that the job runs, which answers the request: the same again reaches nobody.
      const until = new Date(Date.now() + 1_800_000).toISOString();
      const job = { threadId: "thread-1", until, sudoUntil: null, folders: [] };
      h.reply(state({ jobs: [job], phones: [{ id: phone, name: "iPhone" }] }));
      expect(h.asks.work().asks).toEqual([]);
      const sent = h.toMachine.length;
      expect(await h.call("phoneAllow", { id, ...signed })).toEqual({
        problem: "this request was answered already, or taken back",
      });
      expect(h.toMachine).toHaveLength(sent);
      expect(
        h.call("phoneNumber", { machineId: "am_BBBBBBBBBBBBBBBBBBBBBB", phone }),
      ).rejects.toThrow("not set up for agent access");
    } finally {
      h.stopProxy();
    }
  });

  test("a chat allowed until it is removed is told so once, also while its request for more waits; that it was removed begins no turn", async () => {
    const h = await setUp();
    h.reply(state({ jobs: [] }));
    await h.asks.command(ask({ folders: [], sudoMinutes: null }));
    h.reply(state({ jobs: [], grants: ["thread-1"] }));
    expect(h.notices).toHaveLength(1);
    expect(h.asks.work().asks).toEqual([]);
    h.reply(state({ jobs: [] }));
    expect(h.news).toEqual([["thread-1", expect.stringContaining("took this chat's access")]]);
    await h.asks.command(ask());
    h.reply(state({ jobs: [], grants: ["thread-1"] }));
    expect(h.notices).toHaveLength(2);
    expect(h.asks.waits(h.machineId, "thread-1")).toBe(true);
    h.asks.stop();
    h.stopProxy();
  });

  test("a computer whose version knows no jobs gets no frame it does not know: it is asked for the chat, which then asks there for the rest", async () => {
    const h = await setUp(false);
    expect(h.toMachine[0]).not.toHaveProperty("knows");
    await h.asks.command(ask());
    h.reply(state());
    expect((await deviceSsh("laptop", h.socketPath, "x")).err).toContain("its owner was asked");
    expect(h.toMachine.at(-1)).toMatchObject({ type: "ask", threadId: "thread-1" });
    h.reply(state({ grants: ["thread-1"] }));
    // One notice, not one for the chat and one for its request.
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]?.[1]).toContain("omp-app-device ask-folder '~/app' --write");
    expect(h.asks.work().asks).toEqual([]);
    const sent = h.toMachine.length;
    await h.asks.command({ action: "done", scope: SCOPE });
    expect(h.hub.endJob(h.machineId, "thread-1")).toBe(false);
    expect(h.toMachine).toHaveLength(sent);
    // Denied there: the request ends with it.
    await h.asks.command(ask({ minutes: 300 }));
    h.reply(state({ grants: [] }));
    await deviceSsh("laptop", h.socketPath, "x");
    h.reply({ type: "chat-denied", threadId: "thread-1" });
    expect(h.asks.work().asks).toEqual([]);
    h.asks.stop();
    h.stopProxy();
  });

  test("the ssh files pin the machine's host key under its alias, and its session key exists only while on", async () => {
    const h = await setUp();
    const config = await readFile(h.files.configPath, "utf8");
    expect(config).toContain("Host laptop\n");
    expect(config).toContain('ProxyCommand "/usr/bin/omp-app" "device-ssh" %n');
    expect(config).toContain("StrictHostKeyChecking yes");
    expect(await readFile(join(h.files.folder, "known_hosts"), "utf8")).toBe(
      `omp-access-laptop ${HOST_KEY}\n`,
    );
    expect(existsSync(h.files.keyPath("laptop"))).toBe(false);
    h.turnOn();
    await Bun.sleep(20);
    expect(await readFile(h.files.keyPath("laptop"), "utf8")).toBe(
      "session-key-for-this-turn-on\n",
    );
    h.turnOff();
    await Bun.sleep(20);
    expect(existsSync(h.files.keyPath("laptop"))).toBe(false);
    h.stopProxy();
  });
});
