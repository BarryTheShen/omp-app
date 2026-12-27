/**
 * D2's rules for hosts an earlier server left running, against fake hosts on Unix sockets: which hosts a starting
 * server takes over and which it asks to hand their chats back (`adoptRunningHosts`), what `omp-app tui` asks of them
 * (`handBackHosts`), and what an attached host's client reads (`DetachedOmpProcess.attach`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_HOST_PROTOCOL_VERSION } from "@omp-app/contracts/chat-host";
import { removeTree } from "../modules/A1/fs/remove-tree";
import {
  adoptRunningHosts,
  chatMemoryMax,
  handBackHosts,
  restartsWhenSettled,
} from "./detached-process";
import { hostsFolderIsPrivate } from "./hosts-folder";
import type { OmpProcess } from "./omp-process";

const dirs: string[] = [];
const listeners: Bun.UnixSocketListener<undefined>[] = [];

afterEach(async () => {
  for (const listener of listeners.splice(0)) listener.stop(true);
  await Promise.all(dirs.splice(0).map((dir) => removeTree(dir)));
});

async function hostsDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "omp-d2-unit-"));
  dirs.push(dir);
  return dir;
}

interface FakeHost {
  readonly id: string;
  /** Each line a server sent, parsed. */
  readonly received: { method?: string }[];
  readonly socketPath: string;
}

/**
 * A host on `socketPath` that says hello on each connection (unless `silent`), then sends `after`. Asked to hand back,
 * it answers and closes its link and its socket unless `keepsRunning`, as a host finishing a turn does.
 */
function fakeHost(
  socketPath: string,
  options: {
    readonly protocol?: number;
    readonly silent?: boolean;
    /** It says nothing on its first connection only, as one still loading its chat. */
    readonly late?: boolean;
    readonly keepsRunning?: boolean;
    readonly after?: readonly string[];
  } = {},
): FakeHost {
  const id = crypto.randomUUID();
  const received: { method?: string }[] = [];
  const hello = {
    kind: "hello",
    protocol: options.protocol ?? CHAT_HOST_PROTOCOL_VERSION,
    ompVersion: "0.0.0-test",
    methods: ["replay_live", "hand_back"],
    session: { id, file: join(socketPath, "..", `${id}.jsonl`), cwd: "/tmp" },
    pid: 0,
  };
  let partial = "";
  let connections = 0;
  const listener = Bun.listen({
    unix: socketPath,
    socket: {
      open(socket) {
        connections += 1;
        if (options.silent || (options.late && connections === 1)) return;
        socket.write(`${JSON.stringify(hello)}\n${(options.after ?? []).join("")}`);
      },
      data(socket, data) {
        partial += new TextDecoder().decode(data);
        let newline = partial.indexOf("\n");
        while (newline !== -1) {
          const line = JSON.parse(partial.slice(0, newline)) as { id?: string; method?: string };
          partial = partial.slice(newline + 1);
          newline = partial.indexOf("\n");
          received.push(line);
          if (line.method !== "hand_back") continue;
          socket.write(
            `${JSON.stringify({ kind: "response", id: line.id, ok: true, result: { handedBack: true } })}\n`,
          );
          if (!options.keepsRunning) {
            socket.end();
            listener.stop(true);
          }
        }
      },
    },
  });
  listeners.push(listener);
  return { id, received, socketPath };
}

async function until(check: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await Bun.sleep(20);
  }
}

describe("adoptRunningHosts", () => {
  test("takes over a host on this protocol, asks one on another to hand back, and clears a dead socket", async () => {
    const dir = await hostsDir();
    const current = fakeHost(join(dir, "a.sock"));
    const older = fakeHost(join(dir, "b.sock"), { protocol: CHAT_HOST_PROTOCOL_VERSION + 1 });
    const dead = join(dir, "c.sock");
    await writeFile(dead, "");
    await writeFile(`${dead}.log`, "the log of a host that is gone");
    const adopted: string[] = [];
    const handingBack: string[] = [];

    const found = await adoptRunningHosts({
      hostsDir: dir,
      protocol: CHAT_HOST_PROTOCOL_VERSION,
      adopt: (process, hello) => {
        adopted.push(hello.session.id);
        void process.release?.();
      },
      handingBack: (threadId) => handingBack.push(threadId),
    });

    expect(found).toEqual({ adopted: 1, handedBack: 1, silent: 0 });
    expect(adopted).toEqual([current.id]);
    expect(handingBack).toEqual([older.id]);
    await until(() => older.received.some((line) => line.method === "hand_back"));
    expect(current.received.some((line) => line.method === "hand_back")).toBe(false);
    expect(existsSync(dead)).toBe(false);
    expect(existsSync(`${dead}.log`)).toBe(false);
  });

  // Mode bits decide who may enter a folder only off Windows; there the user's temporary folder's access list does.
  test.skipIf(process.platform === "win32")(
    "attaches to nothing in a hosts folder other users may enter: one of them could have put a socket there",
    async () => {
      const dir = await hostsDir();
      const host = fakeHost(join(dir, "a.sock"));
      const adopted: string[] = [];
      const adopt = (process: OmpProcess, hello: { session: { id: string } }) => {
        adopted.push(hello.session.id);
        void process.release?.();
      };
      const options = {
        hostsDir: dir,
        protocol: CHAT_HOST_PROTOCOL_VERSION,
        adopt,
        handingBack: () => undefined,
      };
      await chmod(dir, 0o755);
      expect(await adoptRunningHosts(options)).toEqual({ adopted: 0, handedBack: 0, silent: 0 });
      expect(await handBackHosts({ hostsDir: dir, waitMs: 100 })).toEqual({
        handedBack: 0,
        finishing: 0,
      });
      expect(host.received).toEqual([]);
      await chmod(dir, 0o700);
      expect(await adoptRunningHosts(options)).toEqual({ adopted: 1, handedBack: 0, silent: 0 });
      expect(adopted).toEqual([host.id]);
    },
  );

  test("on Windows, trusts a hosts folder only directly in the user's own temporary folder, and never a file", async () => {
    const dir = await hostsDir();
    expect(hostsFolderIsPrivate(dir, "win32")).toBe(true);
    const deeper = join(dir, "nested");
    await mkdir(deeper);
    expect(hostsFolderIsPrivate(deeper, "win32")).toBe(false);
    const file = join(dir, "a-file");
    await writeFile(file, "");
    expect(hostsFolderIsPrivate(file, "win32")).toBe(false);
  });

  test("leaves a socket whose host says no hello (one another server holds)", async () => {
    const dir = await hostsDir();
    fakeHost(join(dir, "a.sock"), { silent: true });
    const found = await adoptRunningHosts({
      hostsDir: dir,
      protocol: CHAT_HOST_PROTOCOL_VERSION,
      adopt: () => {
        throw new Error("a held host is not taken over");
      },
      handingBack: () => {
        throw new Error("a held host is not asked to hand back");
      },
    });
    expect(found).toEqual({ adopted: 0, handedBack: 0, silent: 1 });
    // Listed, not stat'ed: Windows lists a socket's file but refuses to stat it (EACCES), so existsSync says false there.
    expect(await readdir(dir)).toContain("a.sock");
  }, 10_000);
});

describe("adoptRunningHosts, with a host that says nothing at first", () => {
  test("asks all at once, and takes the late one over when it answers; none once the server stops", async () => {
    const dir = await hostsDir();
    const late = fakeHost(join(dir, "a.sock"), { late: true });
    const ready = fakeHost(join(dir, "b.sock"));
    const closing = new AbortController();
    const adopted: string[] = [];
    const options = {
      hostsDir: dir,
      protocol: CHAT_HOST_PROTOCOL_VERSION,
      adopt: (process: OmpProcess, hello: { session: { id: string } }) => {
        adopted.push(hello.session.id);
        void process.release?.();
      },
      handingBack: () => undefined,
      closing: closing.signal,
      againMs: 50,
    };
    const taking = adoptRunningHosts(options);
    // The one that answers does not wait for the other.
    await until(() => adopted.length === 1, 2_000);
    expect(adopted).toEqual([ready.id]);
    expect(await taking).toEqual({ adopted: 1, handedBack: 0, silent: 1 });
    await until(() => adopted.length === 2);
    expect(adopted).toEqual([ready.id, late.id]);

    closing.abort();
    expect(await adoptRunningHosts(options)).toEqual({ adopted: 0, handedBack: 0, silent: 0 });
    expect(adopted).toHaveLength(2);
  }, 15_000);
});

describe("handBackHosts", () => {
  test("a host that hands back counts as handed back; one still finishing its turn is let go of and reported", async () => {
    const dir = await hostsDir();
    const idle = fakeHost(join(dir, "a.sock"));
    const busy = fakeHost(join(dir, "b.sock"), { keepsRunning: true });
    let asked = 0;

    const taken = await handBackHosts({
      hostsDir: dir,
      waitMs: 500,
      onAsked: (count) => {
        asked = count;
      },
    });

    expect(asked).toBe(2);
    expect(taken).toEqual({ handedBack: 1, finishing: 1 });
    for (const host of [idle, busy]) {
      expect(host.received.filter((line) => line.method === "hand_back").length).toBe(1);
    }
  });

  test("asks nothing of an empty or missing folder", async () => {
    let asked = false;
    const taken = await handBackHosts({
      hostsDir: join(await hostsDir(), "none"),
      waitMs: 100,
      onAsked: () => {
        asked = true;
      },
    });
    expect(taken).toEqual({ handedBack: 0, finishing: 0 });
    expect(asked).toBe(false);
  });
});

describe("an attached host's output", () => {
  test("a client that listens later reads the host's hello, never what came between", async () => {
    const dir = await hostsDir();
    fakeHost(join(dir, "a.sock"), {
      after: [`${JSON.stringify({ kind: "event", seq: 1, event: { type: "agent_start" } })}\n`],
    });
    let attached: OmpProcess | undefined;
    await adoptRunningHosts({
      hostsDir: dir,
      protocol: CHAT_HOST_PROTOCOL_VERSION,
      adopt: (process) => {
        attached = process;
      },
      handingBack: () => undefined,
    });
    if (attached === undefined) throw new Error("not attached");
    await Bun.sleep(100);

    const read: string[] = [];
    const decoder = new TextDecoder();
    attached.onChunk((chunk: Uint8Array) => read.push(decoder.decode(chunk, { stream: true })));
    const lines = read.join("").split("\n").filter(Boolean);
    expect(lines.map((line) => (JSON.parse(line) as { kind: string }).kind)).toEqual(["hello"]);

    await attached.release?.();
  });
});

test("a chat may take a third of the computer's memory up to 8 GB, or what it needs to work in where that is more", () => {
  const GIB = 1024 ** 3;
  expect(chatMemoryMax(0, 24 * GIB)).toBe("33%");
  expect(chatMemoryMax(1.9 * GIB, 24 * GIB)).toBe("33%");
  expect(chatMemoryMax(8 * GIB, 24 * GIB)).toBe("67%");
  expect(chatMemoryMax(0, 8 * GIB)).toBe("50%");
  expect(chatMemoryMax(1.9 * GIB, 8 * GIB)).toBe("75%");
  // A computer of 40 GB: 8 GB, as one of 24 GB gives, and more only for a file that needs it.
  expect(chatMemoryMax(0, 40 * GIB)).toBe("20%");
  expect(chatMemoryMax(8 * GIB, 40 * GIB)).toBe("40%");
});

describe("which adopted hosts are restarted between turns", () => {
  const own = {
    version: "18.12.6",
    methods: ["prompt", "get_state", "get_jobs"],
    features: ["message_host"],
  };
  const current = { ompVersion: "18.12.6", features: ["message_host"] };

  test("a host on this build is kept; one on another omp, or an older build answering fewer methods, is restarted", () => {
    expect(
      restartsWhenSettled({ ...current, methods: ["prompt", "get_state", "get_jobs"] }, own),
    ).toBe(false);
    expect(
      restartsWhenSettled(
        { ...current, ompVersion: "18.12.5", methods: ["prompt", "get_state", "get_jobs"] },
        own,
      ),
    ).toBe(true);
    expect(restartsWhenSettled({ ...current, methods: ["prompt", "get_state"] }, own)).toBe(true);
  });

  test("an older build answering the same methods but lacking a feature of this build is restarted", () => {
    const methods = ["prompt", "get_state", "get_jobs"];
    // Built before the feature list: it sends none.
    expect(restartsWhenSettled({ ompVersion: "18.12.6", methods }, own)).toBe(true);
    expect(restartsWhenSettled({ ompVersion: "18.12.6", methods, features: [] }, own)).toBe(true);
    // A newer build with a feature this one lacks is kept.
    expect(
      restartsWhenSettled(
        { ompVersion: "18.12.6", methods, features: ["message_host", "later"] },
        own,
      ),
    ).toBe(false);
  });

  test("one of another harness goes by its own release", () => {
    const { ompVersion: _omps, ...hello } = { ...current, methods: own.methods, version: "2.0.0" };
    expect(restartsWhenSettled(hello, { ...own, version: "2.0.0" })).toBe(false);
    expect(restartsWhenSettled(hello, { ...own, version: "2.0.1" })).toBe(true);
  });

  test("a newer host answering more is kept, and with no check to compare, only omp's version counts", () => {
    expect(
      restartsWhenSettled(
        { ...current, methods: ["prompt", "get_state", "get_jobs", "newer"] },
        own,
      ),
    ).toBe(false);
    const unchecked = { version: "18.12.6", methods: [], features: [] };
    expect(restartsWhenSettled({ ompVersion: "18.12.6", methods: ["prompt"] }, unchecked)).toBe(
      false,
    );
    expect(restartsWhenSettled({ ompVersion: "18.12.5", methods: ["prompt"] }, unchecked)).toBe(
      true,
    );
  });
});
