import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { YOUR_YES_VARIABLE } from "../../authority/note";
import {
  type Changeable,
  keptIn,
  linkBefore,
  type Meant,
  pinned,
  placesIn,
  under,
  waysPast,
} from "./places";
import { AGENT_NOTE_VARIABLE, LOGIN_PORT, NET_PORT, WALL_VARIABLE, type WallSpec } from "./spec";

/** The system's programs and their settings: what an agent sees of the computer beside its own folders. */
const SYSTEM = ["/usr", "/etc", "/opt", "/nix"] as const;
/** Links into `/usr` on most systems, folders of their own on some. */
const MERGED = ["/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32"] as const;
/** What LibreOffice needs of the system: programs with their libraries, fonts, and its own settings. */
const FOR_OFFICE = [
  "/usr",
  "/nix",
  "/etc/fonts",
  "/etc/ld.so.cache",
  "/etc/alternatives",
  "/etc/libreoffice",
] as const;
/** Folders a program expects, empty and gone with the chat. */
const EMPTY: readonly string[] = ["/run", "/tmp", "/var/tmp"];

/** Variables an agent's programs get from the server's environment; everything else there may be a secret. */
const KEPT_VARIABLES = new RegExp(
  `^(?:LANG|LANGUAGE|LC_\\w+|TZ|USER|LOGNAME|SHELL|TERM|COLORTERM|AWS_EC2_METADATA_DISABLED|GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL)|GIT_CONFIG_SYSTEM|OMP_APP_HANDBACK_MS|PI_AI_CODEX_CLIENT_VERSION|PI_CONFIG_FILES|PI_NO_TITLE|${AGENT_NOTE_VARIABLE}|${YOUR_YES_VARIABLE})$`,
);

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

export interface BuiltWall {
  /** The arguments of `bwrap`, before the command that runs behind the wall. */
  readonly args: readonly string[];
  /** What is to stand at the person's places behind it: the chat's program compares before it does anything else. */
  readonly meant: Meant;
  /** Where the folders lie that the agent may change, and what it may only read in them. */
  readonly folders: readonly string[];
  readonly kept: readonly string[];
}

/** What every wall begins with: the computer's programs and their settings, for reading, and nothing else of it. */
function bareWall(system: readonly string[] = SYSTEM): string[] {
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
  for (const folder of system) if (existsSync(folder)) see(folder);
  for (const folder of MERGED) {
    if (!existsSync(folder)) continue;
    if (lstatSync(folder).isSymbolicLink()) args.push("--symlink", readlinkSync(folder), folder);
    else see(folder);
  }
  args.push("--proc", "/proc", "--dev", "/dev");
  return args;
}

/** A wall for a program of the server's own over what an agent may have written: it reaches no network. */
function quietWall(
  env: Readonly<Record<string, string>>,
  home: string,
  inside: readonly string[],
): readonly string[] {
  const args = [...bareWall(), "--tmpfs", "/tmp"];
  for (const each of programFolders(env.PATH ?? "", home)) args.push("--ro-bind-try", each, each);
  args.push(...inside);
  for (const [name, value] of Object.entries(env)) args.push("--setenv", name, value);
  return args;
}

/** The program changes nothing: it sees `reads` for reading, and nothing else of the person's. */
export function readingWallArguments({
  reads,
  env,
  home,
}: {
  readonly reads: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly home: string;
}): readonly string[] {
  return quietWall(
    env,
    home,
    reads.flatMap((each) => ["--ro-bind-try", each, each]),
  );
}

/**
 * The program sees `folder`, for changing, `files` of the server's for reading, and nothing of the person's. Neither
 * `files` nor `links` stand in `folder`: the way there could be a link of the agent's, which bwrap follows out of the wall
 * it still builds.
 */
export function quietWallArguments({
  folder,
  files,
  links,
  env,
  home,
}: {
  readonly folder: string;
  readonly files: readonly (readonly [from: string, to: string])[];
  readonly links: readonly (readonly [to: string, at: string])[];
  readonly env: Readonly<Record<string, string>>;
  readonly home: string;
}): readonly string[] {
  return quietWall(env, home, [
    ...["--bind", folder, folder],
    ...files.flatMap(([from, to]) => ["--ro-bind", from, to]),
    ...links.flatMap(([to, at]) => ["--symlink", to, at]),
  ]);
}

/** The only folder the program behind `officeWallArguments` may leave anything in. */
export const OFFICE_OUT = "/out";
/** The most it may put into its temporary folder, which lies in the computer's memory. */
const OFFICE_TEMPORARY_BYTES = 500_000_000;

/** LibreOffice over a file from anywhere: it sees that file and what it runs on, and leaves its work in one folder. */
export function officeWallArguments({
  reads,
  out,
}: {
  /** What it reads, each at a place inside that says nothing of the person's. */
  readonly reads: readonly (readonly [from: string, to: string])[];
  readonly out: string;
}): readonly string[] {
  const env = { HOME: "/tmp", PATH: "/usr/bin:/bin", LANG: "C.UTF-8", SAL_USE_VCLPLUGIN: "svp" };
  return [
    ...bareWall(FOR_OFFICE),
    ...["--size", String(OFFICE_TEMPORARY_BYTES), "--tmpfs", "/tmp"],
    ...reads.flatMap(([from, to]) => ["--ro-bind", from, to]),
    ...["--bind", out, OFFICE_OUT, "--chdir", "/tmp"],
    ...Object.entries(env).flatMap(([name, value]) => ["--setenv", name, value]),
  ];
}

/** Builds the wall: the agent's own folders and what the person named, in the places where the person has them. */
export function wallArguments(wall: Wall): BuiltWall {
  const { spec, run, sessions, env } = wall;
  const args = bareWall();
  const see = (path: string) => args.push("--ro-bind-try", path, path);
  const changeable: Changeable[] = [];
  const meant = new Map<string, string>();
  /** Mounts something in what the agent may have changed: never by a link of its own. */
  const mount = (how: "--bind" | "--ro-bind", from: string, to: string) => {
    const link = linkBefore(to, changeable);
    if (link !== null)
      throw new Error(
        `${link} is a link, but the app needs its own folder there. Remove the link.`,
      );
    args.push(how, from, to);
    if (how === "--bind") changeable.push([to, from]);
    // It covers what was there.
    for (const place of meant.keys()) if (under(place, to)) meant.delete(place);
  };
  const change = (from: string, to = from) => mount("--bind", from, to);

  // How many processors there are, for programs that ask (compilers, Node); nothing else of the machine.
  see("/sys/devices/system/cpu");
  // The temporary folder is where the server's is: omp names a folder's chats by whether it lies in there.
  const temporary = env.TMPDIR ?? "/tmp";
  const aside = !EMPTY.includes(temporary) && !under(spec.home, temporary);
  for (const folder of aside ? EMPTY : new Set([...EMPTY, temporary])) args.push("--tmpfs", folder);

  // The person's home folder is the agent's own; into it, for reading, the programs and what the person named.
  change(spec.ownHome, spec.home);
  for (const folder of [...wall.program, ...programFolders(env.PATH ?? "", spec.home)])
    if (linkBefore(folder, changeable) === null) see(folder);
  if (aside) {
    if (linkBefore(temporary, changeable) !== null)
      throw new Error(
        `${temporary} is a link, but the app needs its own folder there. Remove the link.`,
      );
    args.push("--tmpfs", temporary);
    changeable.push([temporary, null]);
  }
  const placeOf = placesIn(readFileSync("/proc/self/mountinfo", "utf8"));
  const put = (from: string, to: string, mayChange: boolean) => {
    mount(mayChange ? "--bind" : "--ro-bind", from, to);
    meant.set(to, placeOf(from));
  };
  const writes = new Set(spec.writes.map((path) => resolve(path)));
  const named = [...new Set([...spec.reads.map((path) => resolve(path)), ...writes])].sort();
  const way = waysPast([...writes, ...spec.changed]);
  const folders: string[] = [];
  const onlyRead: string[] = [];
  for (const path of named) {
    // In a folder it may change: that one brought it, and what it may only read there.
    const over = named.findLast((each) => each !== path && under(path, each));
    const from = over !== undefined && writes.has(over) ? null : way(path);
    if (from === null) continue;
    put(from, path, writes.has(path));
    if (!writes.has(path)) continue;
    // Git runs programs a repository names (hooks, `core.fsmonitor`), at the person's own `git status` there too, and omp
    // those a folder's `.omp` names, as a chat opens in it: what they go by is for reading.
    const kept = named.flatMap((each) => {
      const at = under(each, path) ? way(each) : null;
      return at === null ? [] : writes.has(each) ? keptIn(at) : [at];
    });
    folders.push(from);
    onlyRead.push(...kept);
    for (const [each, isKept] of pinned(from, kept))
      put(each, join(path, each.slice(from.length)), !isKept);
  }
  // omp's folder last, over whatever was named: the login, the other chats and the app's data are in the real one.
  change(spec.ownOmp, spec.agentDir);
  change(sessions);
  change(spec.folder);
  if (spec.work !== undefined) change(spec.work);
  change(run);
  for (const [from, to] of wall.made) mount("--ro-bind", from, to);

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
  return { args, meant: Object.fromEntries(meant), folders, kept: onlyRead };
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
