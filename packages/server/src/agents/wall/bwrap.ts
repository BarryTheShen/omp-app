import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { AGENT_NOTE_VARIABLE, LOGIN_PORT, NET_PORT, WALL_VARIABLE, type WallSpec } from "./spec";

/** The system's programs and their settings: what an agent sees of the computer beside its own folders. */
const SYSTEM = ["/usr", "/etc", "/opt", "/nix"] as const;
/** Links into `/usr` on most systems, folders of their own on some. */
const MERGED = ["/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32"] as const;
/** Folders a program expects, empty and gone with the chat. */
const EMPTY: readonly string[] = ["/run", "/tmp", "/var/tmp"];

/** Variables an agent's programs get from the server's environment; everything else there may be a secret. */
const KEPT_VARIABLES = new RegExp(
  `^(?:LANG|LANGUAGE|LC_\\w+|TZ|USER|LOGNAME|SHELL|TERM|COLORTERM|AWS_EC2_METADATA_DISABLED|GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL)|GIT_CONFIG_SYSTEM|OMP_APP_HANDBACK_MS|PI_AI_CODEX_CLIENT_VERSION|PI_CONFIG_FILES|PI_NO_TITLE|${AGENT_NOTE_VARIABLE})$`,
);

const under = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

/**
 * What the programs on `PATH` need beside the system's folders, for reading: each folder there, and beside a `bin` the
 * libraries it was installed with. Never its parent whole: `~/.cargo` holds a login too, `~/.local/share` the keyring.
 */
export function programFolders(path: string, home: string): readonly string[] {
  const found = new Set<string>();
  for (const folder of path.split(":")) {
    const system = [...SYSTEM, ...MERGED].some((each) => under(folder, each));
    if (!folder.startsWith("/") || folder === home || system || !existsSync(folder)) continue;
    found.add(folder);
    if (basename(folder) !== "bin" || dirname(folder) === home) continue;
    for (const beside of ["lib", "lib64", "libexec", "include"]) {
      const library = join(dirname(folder), beside);
      if (existsSync(library)) found.add(library);
    }
  }
  return [...found];
}

/**
 * The parts of a repository that name programs git runs. In a folder an agent may change they stay as they are: the
 * person's own `git status` there would run what it wrote into them. A work copy's `.git` is a file that names the real
 * one; the folder may be that one itself.
 */
function keptOfGit(folder: string): readonly string[] {
  const git = join(folder, ".git");
  const isFolder = lstatSync(git, { throwIfNoEntry: false })?.isDirectory();
  const own = isFolder === true ? git : existsSync(join(folder, "objects")) ? folder : null;
  const kept =
    own === null
      ? [git]
      : ["config", "config.worktree", "hooks", "modules"].map((name) => join(own, name));
  return kept.filter((path) => existsSync(path));
}

export interface Wall {
  readonly spec: WallSpec;
  /** The host's own folder among the hosts' sockets. */
  readonly run: string;
  /** Where omp keeps the chats of the agent's folder. */
  readonly sessions: string;
  /** What only this program reads of its own, wherever it is installed. */
  readonly program: readonly string[];
  /** What stands at its own place inside, for reading, over the agent's own folders: it may not change it. */
  readonly made: readonly (readonly [from: string, to: string])[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** What every wall begins with: the computer's programs and their settings, for reading, and nothing else of it. */
function bareWall(): string[] {
  const args = [
    // Namespaces of its own: files, processes, network, users, the computer's name. It ends with the keeper.
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--hostname",
    "agent",
    "--clearenv",
  ];
  const see = (path: string) => args.push("--ro-bind-try", path, path);
  for (const folder of SYSTEM) if (existsSync(folder)) see(folder);
  for (const folder of MERGED) {
    if (!existsSync(folder)) continue;
    if (lstatSync(folder).isSymbolicLink()) args.push("--symlink", readlinkSync(folder), folder);
    else see(folder);
  }
  args.push("--proc", "/proc", "--dev", "/dev");
  return args;
}

/**
 * A wall for a program of the server's own over what an agent wrote: it sees `folder`, for changing, with `over` in it
 * for reading (from, to), and reaches no network and nothing of the person's.
 */
export function quietWallArguments({
  folder,
  over,
  env,
  home,
}: {
  readonly folder: string;
  readonly over: readonly (readonly [from: string, to: string])[];
  readonly env: Readonly<Record<string, string>>;
  readonly home: string;
}): readonly string[] {
  const args = [...bareWall(), "--tmpfs", "/tmp"];
  for (const each of programFolders(env.PATH ?? "", home)) args.push("--ro-bind-try", each, each);
  args.push("--bind", folder, folder);
  for (const [from, to] of over) args.push("--ro-bind", from, to);
  for (const [name, value] of Object.entries(env)) args.push("--setenv", name, value);
  return args;
}

/** The arguments of `bwrap` that build the wall, before the command that runs behind it. */
export function wallArguments(wall: Wall): readonly string[] {
  const { spec, run, sessions, env } = wall;
  const args = bareWall();
  const see = (path: string) => args.push("--ro-bind-try", path, path);
  const change = (from: string, to = from) => args.push("--bind", from, to);

  // How many processors there are, for programs that ask (compilers, Node); nothing else of the machine.
  see("/sys/devices/system/cpu");
  // The temporary folder is where the server's is: omp names a folder's chats by whether it lies in there.
  const temporary = env.TMPDIR ?? "/tmp";
  const aside = !EMPTY.includes(temporary) && !under(spec.home, temporary);
  for (const folder of aside ? EMPTY : new Set([...EMPTY, temporary])) args.push("--tmpfs", folder);

  // The person's home folder is the agent's own; into it, for reading, the programs and what the person named.
  change(spec.ownHome, spec.home);
  for (const folder of wall.program) see(folder);
  for (const folder of programFolders(env.PATH ?? "", spec.home)) see(folder);
  if (aside) args.push("--tmpfs", temporary);
  for (const path of spec.reads) see(path);
  for (const path of spec.writes) {
    args.push("--bind-try", path, path);
    for (const kept of keptOfGit(path)) see(kept);
  }
  // omp's folder last, over whatever was named: the login, the other chats and the app's data are in the real one.
  change(spec.ownOmp, spec.agentDir);
  change(sessions);
  change(spec.folder);
  if (spec.work !== undefined) change(spec.work);
  change(run);
  for (const [from, to] of wall.made) args.push("--ro-bind", from, to);

  const proxy = `http://127.0.0.1:${NET_PORT}`;
  const variables: Record<string, string | undefined> = {
    HOME: spec.home,
    PATH: env.PATH,
    TMPDIR: temporary,
    PI_CODING_AGENT_DIR: spec.agentDir,
    [WALL_VARIABLE]: run,
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
    https_proxy: proxy,
    http_proxy: proxy,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    // Node asks for the proxy only when told to.
    NODE_USE_ENV_PROXY: "1",
  };
  for (const [name, value] of Object.entries(env))
    if (KEPT_VARIABLES.test(name)) variables[name] ??= value;
  for (const [name, value] of Object.entries(variables))
    if (value !== undefined) args.push("--setenv", name, value);
  args.push("--chdir", spec.folder);
  return args;
}

/** omp's `models.yml` behind the wall: every provider the person is signed in to, through the wall's own way out. */
export function modelsBehindWall(providers: readonly string[]): string {
  const way = { baseUrl: `http://127.0.0.1:${LOGIN_PORT}`, apiKey: "wall", transport: "pi-native" };
  return JSON.stringify(
    { providers: Object.fromEntries(providers.map((provider) => [provider, way])) },
    null,
    2,
  );
}
