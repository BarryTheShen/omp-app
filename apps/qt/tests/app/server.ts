import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRONT, front, NAME, NAME_AT } from "./front";

/**
 * An app server of the tests' own: the released server package (`OMP_TEST_SERVER`, extracted) on the web tests' fake model
 * (`OMP_TEST_PROVIDER`), with every folder of its own. Nothing in it reads or writes a person's files.
 */
export interface ServerOptions {
  /** Files in the chats' folder, by path. */
  readonly files?: Readonly<Record<string, string>>;
  /** A folder whose files go into the server's data folder first (`threads/…`). */
  readonly data?: string;
  /** A folder whose files go into the agent's folder first (`sessions/…`). */
  readonly agent?: string;
  /** Variables of the server's own (and of the omp it runs). */
  readonly env?: Readonly<Record<string, string>>;
  /** What is put in its folders before it starts. */
  readonly before?: (server: Server) => Promise<void>;
  /** The folder's files are not committed to its git repository. */
  readonly uncommitted?: boolean;
  /** A line of the test's own comes between the app and the server's address: it listens where the name leads. */
  readonly line?: boolean;
}

/** A bad line for all of a file (`OMP_TEST_LINE`, `line.ts`) is given this many times the time. */
export const PATIENCE = /weak|evening|drops out/.test(process.env.OMP_TEST_LINE ?? "") ? 4 : 1;

export const until = async <T>(
  what: string,
  look: () => T | undefined | false | null | Promise<T | undefined | false | null>,
  withinMs = 15_000,
  everyMs = 50,
): Promise<T> => {
  const end = Date.now() + withinMs * PATIENCE;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`${what}: not within ${withinMs / 1000} s`);
    await Bun.sleep(everyMs);
  }
};

export const need = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "")
    throw new Error(`${name} is not set (tests/app/run.sh sets it)`);
  return value;
};

/** Whether the server under test knows a capability (it names each): what an older one lacks is tested as the lack. */
export const serverHas = (capability: string): boolean =>
  spawnSync("grep", ["-qaF", capability, join(need("OMP_TEST_SERVER"), "usr/lib/omp-app/omp-app")])
    .status === 0;

export class Server {
  readonly folder: string;
  readonly port: number;
  /** The port of the address the app is opened at. */
  readonly door: number;
  #front: { close(): Promise<void> } | undefined;
  #provider: ChildProcess | undefined;
  #app: ChildProcess | undefined;

  private constructor(
    readonly root: string,
    port: number,
    readonly more: Readonly<Record<string, string>>,
  ) {
    this.folder = join(root, "workspace");
    this.port = port;
    this.door = FRONT === undefined ? port : port + 1;
  }

  static async start(options: ServerOptions = {}): Promise<Server> {
    const root = await mkdtemp(join(tmpdir(), "desk-server-"));
    const server = new Server(root, 20_000 + Math.floor(Math.random() * 20_000), options.env ?? {});
    for (const name of ["workspace", "home", "agent", "data", "state"])
      await mkdir(join(root, name));
    if (options.data !== undefined) await cp(options.data, join(root, "data"), { recursive: true });
    if (options.agent !== undefined)
      await cp(options.agent, join(root, "agent"), { recursive: true });
    for (const [name, words] of Object.entries(options.files ?? { "README.md": "# Read me\n" })) {
      await mkdir(join(server.folder, name, ".."), { recursive: true });
      await writeFile(join(server.folder, name), words);
    }
    const git = (...args: string[]) =>
      spawnSync("git", ["-C", server.folder, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
    git("init", "-q", "-b", "main");
    if (options.uncommitted !== true) {
      git("add", "-A");
      git("commit", "-q", "-m", "first");
    }
    // The fake model writes its provider into the agent's folder, then says READY; it stops when its input ends.
    const provider = spawn("bun", [need("OMP_TEST_PROVIDER"), join(root, "agent")], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    server.#provider = provider;
    let said = "";
    provider.stdout.on("data", (chunk: Buffer) => {
      said += chunk.toString();
    });
    await until("the fake model", () => said.includes("READY "));
    const config = join(root, "agent/config.yml");
    const kept = existsSync(config) ? readFileSync(config, "utf8") : "";
    if (!kept.includes("fake/fake-model"))
      await writeFile(config, `${kept}modelRoles:\n  default: fake/fake-model\n`);
    if (FRONT !== undefined) {
      const at = { host: options.line === true ? "127.0.0.1" : NAME_AT, port: server.door };
      server.#front = await front(FRONT, at, server.port);
    }
    await options.before?.(server);
    await server.run();
    return server;
  }

  get env(): Record<string, string> {
    const pkg = need("OMP_TEST_SERVER");
    return {
      ...(process.env as Record<string, string>),
      HOME: join(this.root, "home"),
      PI_CODING_AGENT_DIR: join(this.root, "agent"),
      OMP_APP_DATA_DIR: join(this.root, "data"),
      XDG_STATE_HOME: join(this.root, "state"),
      XDG_CONFIG_HOME: join(this.root, "home/.config"),
      XDG_DATA_HOME: join(this.root, "home/.local/share"),
      XDG_CACHE_HOME: join(this.root, "home/.cache"),
      OMP_APP_CHAT_HOST_BIN: join(pkg, "usr/lib/omp-app/chat-host"),
      OMP_APP_UI_ROOT: join(pkg, "usr/share/omp-app/ui"),
      ...(FRONT === undefined ? {} : { OMP_APP_REMOTE_ORIGIN: this.origin }),
      // It finds no newer version of itself: the card about one lay over what a test looks at.
      HTTPS_PROXY: "http://127.0.0.1:9",
      ...this.more,
    };
  }

  /** Starts it (again, after `halt`), on the same port with the same data. */
  async run(): Promise<void> {
    const app = spawn(
      join(need("OMP_TEST_SERVER"), "usr/bin/omp-app"),
      ["--no-open", "--port", String(this.port), this.folder],
      { env: this.env, stdio: "ignore" },
    );
    this.#app = app;
    await until(
      "the server's page",
      async () => {
        try {
          return (await fetch(`http://127.0.0.1:${this.port}`)).ok;
        } catch {
          return false;
        }
      },
      30_000,
    );
  }

  /** The address the app is opened at. */
  get origin(): string {
    return FRONT === undefined ? `http://127.0.0.1:${this.port}` : `https://${NAME}:${this.door}`;
  }

  /** A one-time code to pair a device with. */
  code(): string {
    const { stdout } = spawnSync(join(need("OMP_TEST_SERVER"), "usr/bin/omp-app"), ["pair"], {
      env: this.env,
      encoding: "utf8",
    });
    const code = /[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(stdout)?.[0];
    if (code === undefined) throw new Error(`no pairing code: ${stdout}`);
    return code;
  }

  /** Stops the server; its data stays for `run`. */
  async halt(signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
    const app = this.#app;
    if (app === undefined || app.exitCode !== null) return;
    const ended = new Promise((resolve) => app.once("exit", resolve));
    app.kill(signal);
    await ended;
  }

  async stop(): Promise<void> {
    await this.#front?.close();
    await this.halt();
    this.#provider?.stdin?.end();
    this.#provider?.kill();
  }

  /** The server's own log. */
  log(): string {
    const file = join(this.root, "state/omp-app/omp-app.log");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  }
}
