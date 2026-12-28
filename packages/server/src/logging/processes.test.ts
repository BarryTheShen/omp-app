import { describe, expect, test } from "bun:test";
import { brand } from "@omp-app/contracts/brand";
import { listProcesses, ompProcessLines } from "./report";

// `ps -eo pid,ppid,rss,etime,args` on a machine where the server (pid 500) started chats on the chat host (installed, and
// its entry from source) and omp's command line; the rest are other programs, some of which only mention omp, omp-app or
// a chat's argument in their arguments.
const PS_OUTPUT = [
  "    PID    PPID     RSS     ELAPSED COMMAND",
  "    201     500  380000       02:00 /usr/lib/omp-app/chat-host __omp_app_chat --model fake/fake-model",
  "    202     500  120000       03:00 bun /home/me/.bun/bin/omp models --json",
  "    203       1  380000       09:00 /usr/lib/omp-app/chat-host __omp_app_chat",
  "    204     500   90000       01:00 node /home/me/projects/omp-app/node_modules/.bin/vite preview --port 6280",
  "    205     500   50000       01:00 python3 /tmp/runner.py --target omp-app",
  "    206     999   70000       05:00 /usr/bin/python3 /home/me/nightly-job.py omp-app",
  "    207     500    1000       00:01 ps -eo pid,ppid,rss,etime,args",
  "    208     500  150000       00:30 omp",
  "    209     500    4000       00:30 bash /home/me/projects/omp-app/.data/heavy.sh nice -n 10 bun run test",
  "    210     500  410000       01:30 bun /home/me/omp-app/packages/server/src/chat-host/main.ts __omp_app_chat --model fake/fake-model",
  "    211     500  330000       01:30 /usr/lib/omp-app/chat-host __omp_app_chat --resume /home/me/.omp/agent/sessions/chat.jsonl",
  "    213     500    2000       00:01 grep __omp_app_chat /home/me/.omp/agent/app/omp-app.log",
  // Chats whose programs outlive the server: one an earlier server started, another harness's, and another server's.
  "    214     938  390000       09:30 /usr/lib/omp-app/chat-host __omp_app_chat --app-host-socket=/run/user/1/omp-app-hosts-0a1b/1.sock --resume /home/me/.omp/agent/sessions/other.jsonl",
  "    215     500   90000       00:20 /usr/lib/omp-app/echo --app-host-socket=/run/user/1/omp-app-hosts-0a1b-echo/2.sock /home/me/echo",
  "    216     938  390000       08:30 /usr/lib/omp-app/chat-host __omp_app_chat --app-host-socket=/run/user/1/omp-app-hosts-9f9f/3.sock",
].join("\n");
const HOSTS = "/run/user/1/omp-app-hosts-0a1b";

/** The pids a `listProcesses` listing names (its header and any message line are skipped). */
async function listedPids(owner: number): Promise<number[]> {
  const listing = await listProcesses(owner, HOSTS);
  return listing
    .split("\n")
    .slice(1)
    .map((line) => Number(line.trim().split(/\s+/)[0]))
    .filter((pid) => Number.isInteger(pid));
}

/** A process whose command name (argv[0]) is `name`; it prints `ready` once it is running under that name. */
function namedProcess(name: string) {
  return Bun.spawn(["bash", "-c", `exec -a ${name} sh -c 'echo ready; read line'`], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
}

/**
 * Reads `stdout` until `done` accepts the text so far: the process has reached that point, so no timer is needed.
 * The predicate can wait for several outputs, whose order between processes is not fixed.
 */
async function untilOutput(
  stdout: ReadableStream<Uint8Array>,
  done: (text: string) => boolean,
): Promise<string> {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!done(text)) {
    const { value, done: ended } = await reader.read();
    if (ended) break;
    text += decoder.decode(value);
  }
  reader.releaseLock();
  return text;
}

describe("the debug report's omp processes", () => {
  test("keeps the header, the omp processes and chats that the given pid started and the chats that outlive it, and nothing else", () => {
    const rows = PS_OUTPUT.split("\n");

    const wanted = rows.filter((_, index) => [0, 1, 2, 8, 10, 11, 13, 14].includes(index));
    expect(ompProcessLines(PS_OUTPUT, 500, HOSTS)).toEqual(wanted);
  });

  test("lists only the header when the given pid started no omp process", () => {
    const rows = PS_OUTPUT.split("\n");

    expect(ompProcessLines(PS_OUTPUT, 4242, "/none")).toEqual(rows.slice(0, 1));
  });

  test("says so when no server is running", async () => {
    expect(await listProcesses(undefined, HOSTS)).toBe(
      `(no ${brand.name} server is running, so no omp process is listed)`,
    );
  });

  // The report reads processes from /proc or `ps`; Windows has neither, and its report lists none (platforms PLAN).
  test.skipIf(process.platform === "win32")(
    "lists a real omp-named child of this process, and not another child",
    async () => {
      const omp = namedProcess("omp");
      const other = namedProcess("not-omp");
      try {
        await untilOutput(omp.stdout, (text) => text.includes("ready"));
        await untilOutput(other.stdout, (text) => text.includes("ready"));

        const pids = await listedPids(process.pid);
        expect(pids).toContain(omp.pid);
        expect(pids).not.toContain(other.pid);
      } finally {
        omp.kill();
        other.kill();
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "does not list an omp process that another process started",
    async () => {
      const omp = namedProcess("omp");
      try {
        await untilOutput(omp.stdout, (text) => text.includes("ready"));
        // The child is alive and listed for its own parent (this test process), so the check below is not empty.
        expect(await listedPids(process.pid)).toContain(omp.pid);
        // The process that started this test run did not start the child, so its listing leaves the child out.
        expect(await listedPids(process.ppid)).not.toContain(omp.pid);
      } finally {
        omp.kill();
      }
    },
  );
});
