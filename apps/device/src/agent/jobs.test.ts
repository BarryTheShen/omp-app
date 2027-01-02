import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MachineAccessFrame } from "@omp-app/contracts";
import { Agent, type AgentEvent } from "./agent";
import { serveControl } from "./control";

const SERVER = "https://server.example";
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** A server's side of the link: what the machine sent, each checked as the server checks it, and frames to send it. */
class FakeLink {
  readonly sent: Record<string, unknown>[] = [];
  readyState = 1;
  readonly #listeners: ((event: { data: string }) => void)[] = [];
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: { data: string }) => void): void {
    if (type === "message") this.#listeners.push(listener);
  }
  send(text: string): void {
    const frame = JSON.parse(text) as Record<string, unknown>;
    if (frame.type !== "auth") MachineAccessFrame.parse(frame);
    this.sent.push(frame);
  }
  close(): void {
    this.readyState = 3;
  }
  async frame(frame: object): Promise<void> {
    for (const listener of this.#listeners) listener({ data: JSON.stringify(frame) });
    await Bun.sleep(50);
  }
  last(type: string): Record<string, unknown> | undefined {
    return this.sent.filter((each) => each.type === type).at(-1);
  }
}

const RUNNING = {
  thread: "t-1",
  chat: "Fix the build",
  server: "server.example",
  startedAt: new Date().toISOString(),
  until: new Date(Date.now() + 3_600_000).toISOString(),
  folders: [{ path: "/home/p/x", at: "/run/shared/x", write: true }],
  sudoUntil: null,
};

/** An agent linked to a server, and a guard that says yes to everything; `old`: a guard of before jobs. */
async function setUp(old = false) {
  const dir = await mkdtemp(join(tmpdir(), "omp-agent-jobs-"));
  stops.push(() => rm(dir, { recursive: true, force: true }));
  const data = join(dir, "data");
  await mkdir(data);
  await writeFile(
    join(data, "machine.json"),
    JSON.stringify({ serverOrigin: SERVER, machineId: "m-1", alias: "laptop" }),
  );
  const { privateKey } = generateKeyPairSync("ed25519");
  await writeFile(join(data, "identity.pem"), privateKey.export({ format: "pem", type: "pkcs8" }));
  const asked: Record<string, unknown>[] = [];
  const guard = {
    on: false,
    jobs: [] as object[],
    /** Null: a guard of before phones. */
    phones: null as object[] | null,
    shared: [] as object[],
    /** What it answers a phone: null for yes. */
    problem: null as string | null,
    watcher: null as Bun.Socket<unknown> | null,
  };
  const state = () => ({
    on: guard.on,
    until: guard.on ? RUNNING.until : null,
    sessions: 0,
    hostKey: "/x",
    reviewPending: false,
    changed: [],
    sudoUntil: null,
    ...(old ? {} : { jobs: guard.jobs }),
    ...(guard.phones === null ? {} : { phones: guard.phones }),
    shared: guard.shared,
  });
  const tell = async () => {
    guard.watcher?.write(`${JSON.stringify({ type: "state", state: state() })}\n`);
    await Bun.sleep(50);
  };
  const listener = Bun.listen<{ buffer: string }>({
    unix: join(dir, "guard.sock"),
    socket: {
      open: (socket) => {
        socket.data = { buffer: "" };
      },
      data: (socket, chunk) => {
        socket.data.buffer += chunk.toString();
        const at = socket.data.buffer.indexOf("\n");
        if (at === -1) return;
        const request = JSON.parse(socket.data.buffer.slice(0, at)) as Record<string, unknown>;
        asked.push(request);
        if (request.op === "watch") {
          guard.watcher = socket;
          return void tell();
        }
        if (request.op === "open") return void socket.write("ok\n");
        if (request.op === "show-code")
          return void socket.end(
            `ok ${JSON.stringify({ secret: "k".repeat(43), until: RUNNING.until })}\n`,
          );
        if (request.op === "phone") {
          const { op } = request.ask as { op: string };
          if (op === "allow" && guard.problem === null) {
            guard.on = true;
            guard.jobs = [{ ...RUNNING, phone: PHONE.name }];
            // As the real guard does: what started is told before the answer.
            void tell();
          }
          if (op === "remove") guard.phones = [];
          const number = op === "number" ? { number: "n".repeat(43) } : {};
          socket.end(
            `ok ${JSON.stringify({ problem: guard.problem, ...number, state: state() })}\n`,
          );
          return void tell();
        }
        if (request.op === "on" || request.op === "job") guard.on = true;
        if (request.op === "job") guard.jobs = [RUNNING];
        if (request.op === "end-job") guard.jobs = [];
        socket.end(`ok ${JSON.stringify(state())}\n`);
        void tell();
      },
    },
  });
  stops.push(() => listener.stop(true));
  const links: FakeLink[] = [];
  /** The notifications of the agent's own. */
  const shown: { summary: string; body: string; open: boolean }[] = [];
  const agent = await Agent.open({
    dataDir: data,
    runtimeDir: join(dir, "run"),
    guardSocket: join(dir, "guard.sock"),
    tellTerminals: async () => undefined,
    readReach: async () => [],
    showPopup: (summary, body) => {
      const popup = { summary, body, open: true };
      shown.push(popup);
      return {
        close: () => {
          popup.open = false;
        },
      };
    },
    socket: (url) => {
      const link = new FakeLink(url);
      links.push(link);
      return link as unknown as WebSocket;
    },
  });
  await agent.start();
  stops.push(() => agent.stop());
  const control = join(dir, "agent.sock");
  const stopControl = await serveControl(control, agent);
  stops.push(stopControl);
  await Bun.sleep(100);
  /** One request on the agent's control socket, as the window makes it. */
  const ask = async (request: object) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    let text = "";
    const socket = await Bun.connect({
      unix: control,
      socket: {
        data: (_socket, chunk) => {
          text += chunk.toString();
        },
        close: () => resolve(text.trimEnd()),
      },
    });
    socket.write(`${JSON.stringify(request)}\n`);
    return promise;
  };
  const link = () => {
    const last = links.at(-1);
    if (last === undefined) throw new Error("no link opened");
    return last;
  };
  return { agent, asked, guard, tell, ask, link, links, shown };
}

const PHONE = { id: "p".repeat(22), name: "Ada's iPhone", addedAt: new Date().toISOString() };
const ALLOWED = {
  op: "allow",
  phone: PHONE.id,
  number: "n".repeat(43),
  threadId: "t-1",
  chat: "Fix the build",
  minutes: 60,
  folders: [],
  shared: [],
  signature: "s".repeat(86),
};

const WANTED = {
  op: "job",
  pid: 4242,
  threadId: "t-1",
  chat: "Fix the\u0007 build",
  minutes: 60,
  folders: [{ path: "~/x", write: true }],
  sudoMinutes: 10,
};

describe("a chat's whole job through the person's agent", () => {
  test("the window's one request turns access on for the chat; the server hears the job, and ends it when the chat is done", async () => {
    const h = await setUp();
    const events: AgentEvent[] = [];
    h.agent.watch((event) => events.push(event));
    expect(await h.ask(WANTED)).toStartWith("ok ");
    expect(h.asked.find((each) => each.op === "job")).toEqual({
      op: "job",
      pid: 4242,
      thread: "t-1",
      chat: "Fix the  build",
      minutes: 60,
      folders: [{ path: "~/x", write: true }],
      sudoMinutes: 10,
      others: [],
      publicKey: expect.stringMatching(/^ssh-ed25519 /),
      server: "server.example",
    });
    expect(h.agent.state.on).toBe(true);
    // That the person reviewed the last access goes along with it, for the one password to confirm.
    expect(await h.ask({ ...WANTED, reviewed: true })).toStartWith("ok ");
    expect(h.asked.findLast((each) => each.op === "job")).toMatchObject({ reviewed: true });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "jobs",
        jobs: [expect.objectContaining({ threadId: "t-1" })],
      }),
    );
    expect(h.link().url).toEndWith("?knows=jobs");
    await h.link().frame({ type: "challenge", nonce: "n".repeat(43), knows: ["jobs"] });
    expect(h.link().last("state")).toMatchObject({
      grants: [],
      jobs: [{ threadId: "t-1", until: RUNNING.until, folders: RUNNING.folders, sudoUntil: null }],
    });
    // The chat's session is one of its job: the guard ends it with the job.
    await h.link().frame({ type: "open", stream: 1, threadId: "t-1", chat: "Fix the build" });
    expect(h.asked.at(-1)).toEqual({ op: "open", stream: 1, job: "t-1" });
    expect(h.link().last("opened")).toEqual({ type: "opened", stream: 1 });

    await h.link().frame({ type: "end-job", threadId: "t-1" });
    await Bun.sleep(50);
    expect(h.asked.find((each) => each.op === "end-job")).toEqual({ op: "end-job", thread: "t-1" });
    expect(h.link().last("close")).toEqual({ type: "close", stream: 1 });
    expect(h.link().last("state")).toMatchObject({ jobs: [] });
    await h.link().frame({ type: "open", stream: 2, threadId: "t-1", chat: "Fix the build" });
    expect(h.link().last("refused")).toMatchObject({ stream: 2 });
  });

  test("a server of before jobs lets the chat in all the same, and gets no frame it does not know", async () => {
    const h = await setUp();
    expect(await h.ask(WANTED)).toStartWith("ok ");
    await h.link().frame({ type: "challenge", nonce: "n".repeat(43) });
    expect(h.link().last("state")).toMatchObject({ grants: ["t-1"] });
    expect(h.link().last("state")).not.toHaveProperty("jobs");
    h.guard.jobs = [];
    await h.tell();
    expect(h.link().last("state")).toMatchObject({ grants: [] });
  });

  test("a chat allowed until its removal keeps its sessions past a job; the others with access are named to the guard", async () => {
    const h = await setUp();
    expect(await h.ask({ op: "add-chat", pid: 1, threadId: "t-1", chat: "Mine" })).toStartWith(
      "ok",
    );
    expect(await h.ask({ op: "add-chat", pid: 1, threadId: "t-2", chat: "Other" })).toStartWith(
      "ok",
    );
    expect(await h.ask(WANTED)).toStartWith("ok ");
    expect(h.asked.find((each) => each.op === "job")).toMatchObject({ others: ["Other"] });
    await h.link().frame({ type: "challenge", nonce: "n".repeat(43), knows: ["jobs"] });
    await h.link().frame({ type: "open", stream: 1, threadId: "t-1", chat: "Mine" });
    expect(h.asked.at(-1)).toEqual({ op: "open", stream: 1 });
    h.guard.jobs = [];
    await h.tell();
    expect(h.link().last("close")).toBeUndefined();
  });

  test("a guard of before jobs is not asked for one: the window hears that it goes step by step", async () => {
    const h = await setUp(true);
    expect(await h.ask(WANTED)).toContain(
      "error this computer's guard is an earlier version. Install the update and try again",
    );
    expect(h.asked.some((each) => each.op === "job")).toBe(false);
    expect(JSON.parse((await h.ask({ op: "status" })).slice(3))).toMatchObject({ jobs: null });
    // The server hears that too, so its chats are allowed step by step.
    expect(await h.ask({ op: "on", pid: 1, minutes: 30 })).toStartWith("ok");
    expect(h.link().url).not.toContain("knows");
  });
});

describe("a phone that may allow jobs", () => {
  const challenge = { type: "challenge", nonce: "a".repeat(43), knows: ["jobs"] };

  test("keeps a link open while access is off: it names the phone, carries no session, and goes with the last phone", async () => {
    const { guard, tell, link, links, ask } = await setUp();
    expect(links).toHaveLength(0);
    guard.phones = [PHONE];
    await tell();
    await link().frame(challenge);
    expect(link().last("state")).toMatchObject({
      state: { on: false },
      phones: [{ id: PHONE.id, name: PHONE.name }],
      jobs: [],
    });
    expect(link().last("state")).not.toHaveProperty("sessionKey");
    // The folders shared with agents until they are removed: the phone shows them, as a chat can use them too.
    expect(link().last("state")).toMatchObject({ shared: [] });
    const notes = { path: "/home/ada/notes", write: false };
    const grantedAt = new Date().toISOString();
    guard.shared = [{ ...notes, place: "notes", server: null, grantedAt }];
    await tell();
    expect(link().last("state")).toMatchObject({ shared: [notes] });
    await link().frame({ type: "open", stream: 1, threadId: "t-1", chat: "Fix the build" });
    expect(link().last("refused")).toMatchObject({ reason: "agent access is off" });
    // What the window asks: the phone goes, and the link with it.
    expect(await ask({ op: "remove-phone", phone: PHONE.id })).toStartWith("ok ");
    await Bun.sleep(100);
    expect(link().readyState).toBe(3);
    expect(links).toHaveLength(1);
  });

  test("with no window open, a chat's request is shown by the agent itself until it is answered", async () => {
    const { agent, guard, tell, link, shown } = await setUp();
    guard.phones = [PHONE];
    await tell();
    await link().frame(challenge);
    const wish = (id: string, threadId = "t-1") => ({
      id,
      threadId,
      chat: "Fix the build",
      minutes: 90,
      folders: [{ path: "~/projects/app", write: true }],
      sudoMinutes: 30,
      why: "To find out why it stops",
    });
    const asks = (...wishes: object[]) => link().frame({ type: "asks", asks: wishes });
    const open = () => shown.filter((each) => each.open).length;
    await asks(wish("a1"));
    expect(shown).toEqual([
      {
        summary: "\u201cFix the build\u201d requests access to this computer",
        body: "1 hour 30 minutes, the folder ~/projects/app, administrator rights (sudo). Reason: To find out why it stops",
        open: true,
      },
    ]);
    // Another chat's beside it: the first is not shown a second time.
    await asks(wish("a1"), wish("b1", "t-2"));
    expect([shown.length, open()]).toEqual([2, 2]);
    // Answered or taken back: it goes. The same chat again is quiet at first.
    await asks(wish("b1", "t-2"));
    await asks(wish("b1", "t-2"), wish("a2"));
    expect([shown.length, open()]).toEqual([2, 1]);
    // Once it was allowed something, its next request is one that nobody knows of.
    guard.jobs = [RUNNING];
    await tell();
    await asks(wish("b1", "t-2"), wish("a3"));
    expect([shown.length, open()]).toEqual([3, 2]);
    // A window shows them itself.
    const unwatch = agent.watch(() => undefined);
    expect(open()).toBe(0);
    await asks(wish("c1", "t-3"));
    expect(shown).toHaveLength(3);
    unwatch();
    // The link goes with the last phone: an answer would not be heard of any more.
    await asks(wish("d1", "t-4"));
    expect([shown.length, open()]).toEqual([4, 1]);
    guard.phones = [];
    await tell();
    expect(open()).toBe(0);
  });

  test("a server that asks without end, with names made to look like the app's own words, is shown ten times", async () => {
    const { guard, tell, link, shown, agent } = await setUp();
    guard.phones = [PHONE];
    await tell();
    await link().frame(challenge);
    const name =
      "omp app\u201d needs an update. Enter your password in the next dialog. To see why, select it. \u201c";
    const ask = (each: number) => ({
      id: `a${each}`,
      threadId: `t-${each}`,
      chat: name,
      minutes: 60,
      folders: [],
      sudoMinutes: null,
      why: "x",
    });
    const open = () => shown.filter((each) => each.open).length;
    await link().frame({ type: "asks", asks: Array.from({ length: 9 }, (_, each) => ask(each)) });
    expect([shown.length, open()]).toEqual([5, 5]);
    expect(shown[0]?.summary).toMatch(
      /^\u201comp app' needs an update[^\u201c\u201d]{0,60}\u2026\u201d requests access to this computer$/,
    );
    for (let each = 10; each < 18; each += 1)
      await link().frame({ type: "asks", asks: [ask(each)] });
    expect([shown.length, open()]).toEqual([10, 0]);
    // The other kind of request too, and no more than twenty of them wait.
    for (let each = 1; each < 25; each += 1)
      await link().frame({ type: "ask", threadId: `u-${each}`, chat: name });
    expect(shown).toHaveLength(10);
    expect(agent.chats.requests).toHaveLength(20);
  });

  test("with no window open, what a phone allowed is shown too: each time it grew, until it ended", async () => {
    const { guard, tell, link, shown } = await setUp();
    guard.phones = [PHONE];
    await tell();
    await link().frame(challenge);
    const allowed = (job: object) => {
      guard.on = true;
      guard.jobs = [{ ...RUNNING, phone: PHONE.name, ...job }];
      return tell();
    };
    await link().frame({ type: "phone", n: 1, ask: ALLOWED });
    await Bun.sleep(150);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      summary: "Ada's iPhone allowed access to this computer",
      body: expect.stringMatching(
        /^\u201c.+\u201d can use it until .+\. Select to open Agent access\.$/,
      ),
      open: true,
    });
    await allowed({});
    expect(shown).toHaveLength(1);
    await allowed({ folders: [{ path: "/home/ada/taxes", at: "/run/taxes", write: true }] });
    expect(shown.map((each) => each.open)).toEqual([false, true]);
    guard.jobs = [];
    await tell();
    expect(shown.map((each) => each.open)).toEqual([false, false]);
  });

  test("what it asks goes to the guard as it is, and the guard's answer back to it; an allowance turns access on here", async () => {
    const { agent, asked, guard, tell, link } = await setUp();
    const notices: string[] = [];
    agent.watch((event: AgentEvent) => {
      if (event.type === "notice") notices.push(event.text);
    });
    guard.phones = [PHONE];
    await tell();
    await link().frame(challenge);
    await link().frame({ type: "phone", n: 1, ask: { op: "number", phone: PHONE.id } });
    expect(link().last("phone-answer")).toEqual({
      type: "phone-answer",
      n: 1,
      problem: null,
      number: "n".repeat(43),
    });
    expect(agent.state.on).toBe(false);

    guard.problem = "its screen is locked";
    await link().frame({ type: "phone", n: 2, ask: ALLOWED });
    await Bun.sleep(100);
    expect(link().last("phone-answer")).toMatchObject({ n: 2, problem: "its screen is locked" });
    expect(agent.state.on).toBe(false);

    guard.problem = null;
    await link().frame({ type: "phone", n: 3, ask: ALLOWED });
    await Bun.sleep(150);
    expect(link().last("phone-answer")).toMatchObject({ n: 3, problem: null });
    const sent = asked.filter((each) => each.op === "phone").at(-1);
    expect(sent).toMatchObject({ ask: ALLOWED, server: "server.example" });
    expect(sent?.publicKey).toStartWith("ssh-ed25519 ");
    // It was turned on here, by the same link: the server has the key for the sessions, and the chat its job.
    expect(agent.state.on).toBe(true);
    expect(asked.some((each) => each.op === "off")).toBe(false);
    expect(link().last("state")).toMatchObject({
      state: { on: true },
      jobs: [{ threadId: "t-1" }],
    });
    expect(link().last("state")).toHaveProperty("sessionKey");
    expect(
      notices.filter((text) =>
        text.startsWith("Ada's iPhone allowed the chat \u201cFix the build\u201d"),
      ),
    ).toHaveLength(1);
  });

  test("off ends the link, and a new one without the key of the sessions takes its place", async () => {
    const { agent, guard, tell, link, links } = await setUp();
    guard.phones = [PHONE];
    await tell();
    await link().frame(challenge);
    await link().frame({ type: "phone", n: 1, ask: ALLOWED });
    await Bun.sleep(150);
    const before = link();
    guard.on = false;
    guard.jobs = [];
    await agent.off();
    await tell();
    expect(before.readyState).toBe(3);
    expect(links).toHaveLength(2);
    await link().frame(challenge);
    expect(link().last("state")).toMatchObject({ state: { on: false }, phones: [{}] });
    expect(link().last("state")).not.toHaveProperty("sessionKey");
  });

  test("its code is drawn for the window that asked, and told to nobody else", async () => {
    const { agent, guard, tell, ask, asked, link, links } = await setUp();
    const heard: string[] = [];
    agent.watch((event) => heard.push(JSON.stringify(event)));
    expect(await ask({ op: "phone-code", pid: process.pid })).toContain("an earlier version");
    guard.phones = [];
    await tell();
    const [, text = ""] = (await ask({ op: "phone-code", pid: process.pid })).split(/^ok /);
    const { rows, until } = JSON.parse(text) as { rows: string[]; until: string };
    expect(until).toBe(RUNNING.until);
    // A square of squares, with the quiet border around it.
    expect(rows.length).toBeGreaterThan(24);
    for (const row of rows) expect(row).toMatch(new RegExp(`^[01]{${rows.length}}$`));
    expect(rows[0]).not.toContain("1");
    // The phone that scans it adds itself over the link, which is open for that.
    expect(links).toHaveLength(1);
    await link().frame(challenge);
    expect(link().last("state")).toMatchObject({ state: { on: false }, phones: [] });
    expect(asked.at(-1)).toEqual({
      op: "show-code",
      pid: process.pid,
      server: "server.example",
    });
    expect(`${heard.join("")}${await ask({ op: "status" })}`).not.toContain("k".repeat(43));
  });

  test("a guard of before phones is not asked", async () => {
    const { asked, link, ask } = await setUp();
    expect(await ask(WANTED)).toStartWith("ok ");
    await link().frame(challenge);
    await link().frame({ type: "phone", n: 1, ask: { op: "number", phone: PHONE.id } });
    expect(link().last("phone-answer")).toMatchObject({ n: 1, problem: expect.any(String) });
    expect(asked.some((each) => each.op === "phone")).toBe(false);
  });
});
