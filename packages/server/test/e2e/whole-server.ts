/**
 * A whole server on real omp and the fake model, its chats' hosts outliving it (`OMP_APP_DETACHED_HOSTS=1`), so a test can
 * stop it and start the next one on the same data. The test's own runtime folder has no systemd bus, so hosts start in a
 * session of their own, as on a machine without a user service manager. Or one with other harnesses beside omp, or in its
 * place.
 */
import { mkdir, mkdtemp, readdir, readlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createAppClient, type WebSocketLike } from "@omp-app/client";
import {
  type CompositionServer,
  type CompositionServerOptions,
  createCompositionServer,
} from "../../scripts/dev";
import { removeTree } from "../../src/modules/A1/fs/remove-tree";

const FAKE_PROVIDER = resolve(import.meta.dir, "../fake-provider/fake-openai-server.ts");
const roots: string[] = [];
const servers: CompositionServer[] = [];
const providers: Bun.Subprocess[] = [];

/** Ends what the tests of this file started: call it after each. */
export async function endServers(): Promise<void> {
  for (const server of servers.splice(0)) await server.stop().catch(() => undefined);
  // A chat's program outlives its server on purpose, one with a goal for good, and so does the helper process omp starts.
  for (const root of roots) await signalThose((at) => at.startsWith(`${root}/`), "SIGKILL");
  for (const provider of providers.splice(0)) {
    provider.kill();
    await provider.exited;
  }
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
}

/** Gives a signal to the processes that `are` says it of, by the folder each runs in and its command line. */
async function signalThose(
  are: (at: string, line: string) => boolean,
  which: NodeJS.Signals,
): Promise<void> {
  for (const pid of (await readdir("/proc")).filter((name) => /^\d+$/.test(name))) {
    const [at, line] = await Promise.all([
      readlink(`/proc/${pid}/cwd`).catch(() => ""),
      Bun.file(`/proc/${pid}/cmdline`)
        .text()
        .catch(() => ""),
    ]);
    if (!are(at, line)) continue;
    try {
      process.kill(Number(pid), which);
    } catch {
      // It ended by itself meanwhile.
    }
  }
}

async function startFakeProvider(agentDir: string, env: Record<string, string>): Promise<void> {
  const provider = Bun.spawn(["bun", FAKE_PROVIDER, agentDir], {
    cwd: agentDir,
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  providers.push(provider);
  const reader = provider.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (!text.includes("READY ")) {
      const { done, value } = await reader.read();
      if (done) throw new Error("the fake provider exited before READY");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function until(check: () => boolean | Promise<boolean>, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await Bun.sleep(100);
  }
}

/** Ends the program of each chat in this folder or below it, as a crash or a restart of the computer does. */
export const crash = (folder: string, which: "SIGKILL" | "SIGTERM" = "SIGKILL"): Promise<void> =>
  signal(folder, which);

/** Gives a signal to the program of each chat in this folder or below it. */
export const signal = (folder: string, which: NodeJS.Signals): Promise<void> =>
  signalThose(
    (at, line) => `${at}/`.startsWith(`${folder}/`) && line.includes("app-host-socket"),
    which,
  );

export type RunningServer = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["start"]>>;

/**
 * A test's folders and the fake model (`given`: its own settings), and how to start a server on them with detached hosts.
 * `harnesses`: the ones beside omp; `omp: false`: on a computer where omp cannot run.
 */
export async function setup(
  handbackMs: string,
  given: Record<string, string> = {},
  { harnesses, omp = true }: Pick<CompositionServerOptions, "harnesses"> & { omp?: boolean } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "omp-d2-"));
  roots.push(root);
  const [home, agentDir, appDataDir, folder, runtime] = [
    "home",
    "agent",
    "app",
    "workspace",
    "run",
  ].map((name) => join(root, name)) as [string, string, string, string, string];
  await Promise.all([home, agentDir, appDataDir, folder, runtime].map((dir) => mkdir(dir)));
  // Not the running app's own settings, nor the variables the app gives its chats' omp, which a shell inside one of
  // them has (its settings overlay, that chat's session), as the web specs' harness leaves them out (`real-omp.ts`).
  const inherited = Object.fromEntries(
    Object.entries(Bun.env).filter(
      ([key]) =>
        ![
          "OMP_APP_REMOTE_ORIGIN",
          "OMP_APP_FRAME_ANCESTORS",
          "OMP_APP_HOST_SOCKET",
          "PI_CONFIG_FILES",
          "PI_SESSION_FILE",
          "PI_SESSION_ID",
        ].includes(key),
    ),
  );
  const env = {
    ...inherited,
    HOME: home,
    PI_CODING_AGENT_DIR: agentDir,
    OMP_APP_DATA_DIR: appDataDir,
    XDG_RUNTIME_DIR: runtime,
    ANTHROPIC_API_KEY: ["sk", "ant", "k".repeat(30)].join("-"),
    OMP_APP_DETACHED_HOSTS: "1",
    OMP_APP_HANDBACK_MS: handbackMs,
    ...given,
  } as Record<string, string>;
  if (omp) await startFakeProvider(agentDir, env);
  /** `harnesses`: others than the computer's, as a server from another time has them. */
  const start = async (
    options: Pick<CompositionServerOptions, "quietSummary" | "harnesses"> = {},
  ) => {
    const server = await createCompositionServer({
      port: 0,
      env,
      homeDir: home,
      agentDir,
      appDataDir,
      ompArgs: ["--model", "fake/fake-model"],
      ...(omp ? {} : { ompBin: join(root, "no-omp") }),
      ...(harnesses === undefined ? {} : { harnesses }),
      ...options,
    });
    servers.push(server);
    return link({ server });
  };
  /** The server with a client of its own, as one more device has it. */
  const link = <
    Of extends { readonly server: Awaited<ReturnType<typeof createCompositionServer>> },
  >({
    server,
  }: Of) => ({
    server,
    client: createAppClient({
      url: `ws://127.0.0.1:${server.port}/ws`,
      token: server.token,
      webSocketFactory: (url) =>
        new WebSocket(url, { headers: { Origin: server.url } }) as unknown as WebSocketLike,
      reconnect: { maxAttempts: 1 },
    }),
  });
  const stop = async (running: Awaited<ReturnType<typeof start>>) => {
    running.client.dispose();
    await running.server.stop();
    servers.splice(servers.indexOf(running.server), 1);
  };
  /** The sockets of omp's hosts, or of another harness's, by name, in the server's own folder of them. */
  const sockets = async (harness?: string): Promise<string[]> => {
    const whose = harness === undefined ? /^omp-app-hosts-[^-]+$/ : new RegExp(`-${harness}$`);
    const dirs = (await readdir(runtime)).filter((name) => whose.test(name));
    if (dirs.length !== 1) return [];
    const dir = join(runtime, dirs[0] as string);
    return (await readdir(dir))
      .filter((name) => name.endsWith(".sock"))
      .map((name) => join(dir, name));
  };
  /** What the fake model was asked so far, as it was sent. */
  const requests = (): Promise<string> => Bun.file(join(root, "requests.jsonl")).text();
  return { folder, env, agentDir, appDataDir, start, link, stop, sockets, requests };
}
