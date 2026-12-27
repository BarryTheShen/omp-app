/**
 * The keeper of one job's wall: a program of its own (`CHAT_HOST_WALL_ARG`), outside the wall and beside the server, so
 * that the job goes on while the server is replaced. It builds the wall, runs the chat behind it, and stands at its two
 * ways out:
 * - to the model: omp's own gateway (`@oh-my-pi/pi-ai/auth-gateway`) on this computer's sign-ins. The omp behind the wall
 *   sends what it would send the provider, and gets the reply; the login never goes in;
 * - to the network: a proxy for the hosts the person named (`way-out.ts`), and the ports of this computer among them.
 *
 * It ends with the chat, and the chat with it.
 */
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { createAuthGatewayRouter } from "@oh-my-pi/pi-ai/auth-gateway";
import { NO_AUTH_SENTINEL } from "@oh-my-pi/pi-ai/auth-retry";
import { PROVIDER_DESCRIPTORS } from "@oh-my-pi/pi-catalog/provider-models";
import { getCodexClientVersion } from "@oh-my-pi/pi-catalog/wire/codex-version";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { discoverAuthStorage } from "@oh-my-pi/pi-coding-agent/sdk";
import { sessionDirForCwd } from "@oh-my-pi/pi-coding-agent/session/session-paths";
import { beginStay } from "../agents/stays";
import { dollarsAllowed } from "../agents/store";
import { modelsBehindWall, wallArguments } from "../agents/wall/bwrap";
import { Purse } from "../agents/wall/purse";
import { lead } from "../agents/wall/relay";
import {
  LOGIN_SOCKET,
  MEANT_FILE,
  NET_SOCKET,
  ownPorts,
  refusedBeside,
  SEARCH_ENGINES,
  socketOfPort,
  WallFile,
} from "../agents/wall/spec";
import { openWayOut } from "../agents/wall/way-out";
import { writeFileAtomic } from "../modules/A1/fs/atomic-file";

/** What the omp behind the wall asks its model's way out for; the gateway's other pages tell of the accounts. */
const GATEWAY_PATHS: readonly string[] = ["/v1/pi/stream", "/v1/pi/models"];

/** The person's own choices the agent's omp goes by too. */
const SHARED_SETTINGS = [
  "enabledModels",
  "modelProviderOrder",
  "defaultThinkingLevel",
  "serviceTier",
  "compaction",
] as const;

/** Where omp looks for new models by itself: refused as every host is, but the person hears nothing of it. */
const OMPS_OWN = "catalog.stencil.so";
/** A host as it may be told: an agent's program can ask for any words. */
const HOST = /^[a-z0-9.:_-]{1,253}$/;
/** How many different refused hosts of one chat are told. */
const REFUSED_MAX = 200;

/** What a model's answer says once the agent has used the dollars its page allows. */
const DOLLARS_GONE =
  "This agent has used the dollars its page allows for seven days. It goes on when the user allows more.";

/** The signals that end the keeper reach the chat, which closes itself as it would without a wall. */
const ENDING = ["SIGTERM", "SIGINT", "SIGHUP"] as const;

/** `<the wall's file> <the chat's whole command>`: runs the command behind the wall and ends with its exit code. */
export async function runKeeper([file, ...command]: readonly string[]): Promise<never> {
  if (file === undefined || command.length === 0)
    throw new Error("The wall needs its file and a command.");
  const spec = WallFile.parse(JSON.parse(await readFile(file, "utf8")));
  await writeFileAtomic(file, JSON.stringify({ ...spec, pid: process.pid }));
  const { run, made } = spec;
  const sessions = sessionDirForCwd(spec.folder, join(spec.agentDir, "sessions"));
  for (const folder of [spec.ownHome, spec.ownOmp, sessions, run, spec.work])
    if (folder !== undefined) await mkdir(folder, { recursive: true, mode: 0o700 });

  // The settings' folder is the app's own: what an agent writes into its folder is read behind the wall alone.
  const settings = await Settings.init({ cwd: made });
  const storage = await discoverAuthStorage(undefined, { settings });
  const registry = new ModelRegistry(storage, undefined, { settings });
  await registry.hydrateCredentialScopedModelCaches();
  registry.refreshInBackground();
  const purse = new Purse(file, spec, () => dollarsAllowed(spec.definition));
  const observe = storage.usage.observe.bind(storage.usage);
  storage.usage.observe = (answer) => {
    purse.pay(answer.costUsd ?? 0);
    observe(answer);
  };
  const gateway = createAuthGatewayRouter({
    storage,
    resolveModel: (id) => {
      const slash = id.indexOf("/");
      return registry.find(id.slice(0, slash), id.slice(slash + 1));
    },
    listModels: () => registry.getAvailable(),
  });
  const login = Bun.serve({
    unix: join(run, LOGIN_SOCKET),
    maxRequestBodySize: 1024 ** 3,
    async fetch(request, server) {
      if (!GATEWAY_PATHS.includes(new URL(request.url).pathname))
        return new Response("Not found", { status: 404 });
      if (request.method === "POST" && (await purse.isEmpty()))
        return Response.json(
          { error: { type: "permission_error", message: DOLLARS_GONE } },
          { status: 403 },
        );
      // A model may think for minutes before its first word.
      server.timeout(request, 0);
      return gateway.route(request, "agent");
    },
  });

  const refused = new Set<string>([OMPS_OWN]);
  const refusals = createWriteStream(refusedBeside(file), { flags: "a", mode: 0o600 });
  const net = openWayOut({
    path: join(run, NET_SOCKET),
    hosts: spec.hosts,
    onRefused: ({ host, port }) => {
      const asked = port === 443 || port === 80 ? host : `${host}:${port}`;
      if (refused.has(asked) || refused.size > REFUSED_MAX || !HOST.test(asked)) return;
      refused.add(asked);
      refusals.write(`${asked}\n`);
    },
  });

  for (const port of ownPorts(spec.hosts))
    lead({ unix: join(run, socketOfPort(port)) }, { hostname: "localhost", port });

  const git = join(made, "gitconfig");
  await writeFileAtomic(git, await gitSettings());
  const models = join(made, "models.yml");
  const providers = new Set(registry.getAvailable().map(({ provider }) => provider));
  // One that needs no key (a model on the person's own computer) has none to be found; the gateway wants to be told so.
  for (const provider of providers)
    if (storage.keys.source(provider) === undefined)
      storage.keys.setRuntime(provider, NO_AUTH_SENTINEL);
  await writeFileAtomic(models, modelsBehindWall([...providers]));
  const shared = join(made, "shared.yml");
  const own = settings.getGlobalSettings() as Readonly<Record<string, unknown>>;
  const others = PROVIDER_DESCRIPTORS.map(({ providerId }) => providerId);
  const [engine, ...engines] = SEARCH_ENGINES;
  await writeFileAtomic(
    shared,
    JSON.stringify(
      {
        ...Object.fromEntries(SHARED_SETTINGS.map((key) => [key, own[key]])),
        modelRoles: { ...record(own.modelRoles), web: engine },
        retry: {
          ...record(own.retry),
          fallbackChains: { ...record(record(own.retry).fallbackChains), web: engines },
        },
        // omp asks many providers for their models without a login: behind the wall each would be a host refused.
        disabledProviders: [
          ...(Array.isArray(own.disabledProviders) ? own.disabledProviders : []),
          ...others.filter((provider) => provider !== "web" && !providers.has(provider)),
        ],
        // The wall says what the agent may do; nobody sits there to approve each step.
        tools: { approvalMode: "yolo" },
      },
      null,
      2,
    ),
  );

  const overlays = (process.env.PI_CONFIG_FILES ?? "").split(":").filter((path) => path !== "");
  const bwrap = Bun.which("bwrap");
  if (bwrap === null) throw new Error("bubblewrap (bwrap) is gone from the server's computer.");
  const since = Date.now();
  const { args, meant, folders, kept } = wallArguments({
    spec,
    run,
    sessions,
    program: ownProgram(),
    made: [
      [made, made],
      [models, join(spec.agentDir, "models.yml")],
      ...overlays.filter((path) => existsSync(path)).map((path) => [path, path] as const),
    ],
    env: {
      ...process.env,
      // The agent's own settings stand over the person's.
      PI_CONFIG_FILES: [shared, ...overlays].join(":"),
      // Told, omp does not ask the internet for it at each start.
      PI_AI_CODEX_CLIENT_VERSION: getCodexClientVersion(),
      GIT_CONFIG_SYSTEM: git,
    },
  });
  await writeFile(join(run, MEANT_FILE), JSON.stringify(meant));
  if (folders.length > 0)
    await beginStay(dirname(spec.definition), { pid: process.pid, file, since, folders, kept });
  const wall = Bun.spawn(
    [bwrap, ...args, "--", ...command],
    // Its own environment is nothing: it is the first process behind the wall, where every other can read it.
    { cwd: made, env: {}, stdin: "ignore", stdout: "inherit", stderr: "inherit" },
  );
  for (const signal of ENDING)
    process.on(signal, () => {
      void commandBehind(wall.pid).then((pid) => {
        try {
          process.kill(pid ?? wall.pid, signal);
        } catch {
          // It ended meanwhile.
        }
      });
    });
  const code = await wall.exited;
  net.close();
  await purse.written();
  await login.stop(true);
  gateway.close();
  process.exit(wall.signalCode === null ? code : 128 + (constants.signals[wall.signalCode] ?? 0));
}

/** A part of the person's settings that holds named values; anything else is none. */
const record = (part: unknown): Readonly<Record<string, unknown>> =>
  typeof part === "object" && part !== null && !Array.isArray(part)
    ? (part as Readonly<Record<string, unknown>>)
    : {};

/**
 * What an agent's git goes by where a repository says nothing: the computer's own settings, and the person's name, as
 * their other chats' commits are made in it. The rest of the person's settings stays out.
 */
async function gitSettings(): Promise<string> {
  const read = async (key: string): Promise<string> => {
    const asked = Bun.spawn(["git", "config", "--global", "--get", key], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    return (await asked.stdout.text()).trim();
  };
  const computers = "[include]\n\tpath = /etc/gitconfig\n";
  if (Bun.which("git") === null) return computers;
  const [name, email] = await Promise.all([read("user.name"), read("user.email")]);
  if (name === "" || email === "") return computers;
  return `${computers}[user]\n\tname = ${JSON.stringify(name)}\n\temail = ${JSON.stringify(email)}\n`;
}

/** Where this program lies: the compiled one's folder; from source, Bun's own and the whole checkout. */
function ownProgram(): readonly string[] {
  const folders = [dirname(process.execPath)];
  for (let folder = import.meta.dir; dirname(folder) !== folder; folder = dirname(folder))
    if (existsSync(join(folder, "bun.lock"))) return [...folders, folder];
  return folders;
}

/**
 * The process of the command behind the wall as this side sees it: `bwrap` waits outside, its first process inside looks
 * after the others there, and the command is that one's first child. A signal to `bwrap` itself would end the chat hard.
 */
async function commandBehind(wall: number): Promise<number | null> {
  const childOf = async (pid: number): Promise<number | null> => {
    const text = await readFile(`/proc/${pid}/task/${pid}/children`, "utf8").catch(() => "");
    const first = Number(text.trim().split(" ")[0]);
    return Number.isSafeInteger(first) && first > 0 ? first : null;
  };
  const first = await childOf(wall);
  return first === null ? null : childOf(first);
}
