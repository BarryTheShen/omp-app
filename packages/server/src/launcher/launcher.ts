/**
 * The pieces of the installed app's command (`omp-app`) that are worth testing on their own: the
 * command line, the one-instance-per-user record, the search path the chats' omp runs with, the
 * check that the port is free, and the start that attaches to an instance that took the port first.
 * `scripts/omp-app.ts` wires them to the server.
 */

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import {
  ACCESS_JOB_LIMITS,
  AccessAlias,
  LAUNCH_TICKET_PATH,
  LaunchTicket,
  SecretName,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { z } from "zod";
import { stateDirectory } from "../logging";
import { type MaintenanceCommand, parseMaintenance } from "./maintenance-cli";
import type { SecretCommand } from "./secrets-cli";

export const DEFAULT_PORT = 4317;

export const USAGE = `Usage: ${brand.command} [folder] [options]${brand.command === "omp-app" ? "" : " (omp-app runs as well)"}
       omp-app tui [folder] [-- omp's options]
       omp-app pair
       omp-app devices [remove <device>]
       omp-app relay <app address> [--code <code>] [--port <n>]
       omp-app guide [<words>]
       omp-app thread <thread id> [--step <step>] [--text <words>] [--kind <kind>] [--title <name>] [--eta <time>] [--close]
       omp-app agent wake <agent> --from <name> <text>
       omp-app watch add <name> --for "<what for>" [options] -- <command> | list | stop <name>
       omp-app access ask <computer> --for <time> --why "<one line>" [options] | status | done | withdraw
       omp-app secret [add <name> [--replace] | remove <name>]
       omp-app logs [--lines <n>]
       omp-app debug-report
       omp-app maintenance status | hold <minutes> <reason> | release | pause | resume <chat id>... | open <chat id>...

Starts ${brand.name} and opens it in your browser. The package includes the omp version that the app
uses.

  folder         the working folder (default: the current folder)
  --port <n>     the port of the server (default: ${DEFAULT_PORT}, or a free port if it is in use)
  --no-open      do not open the browser
  -v, --version  print the version
  -h, --help     print this help

Use omp in the terminal with the same chats:
  tui            open omp's own terminal app in the folder, in a tmux session. The session continues
                 when you leave it (Ctrl+B, then D) or lose the connection. Run the command again
                 to return. Enter omp's own options after --.
                 Example: omp-app tui -- --resume <chat id>

Manage paired devices. Each device is paired once and stays paired until you remove it:
  pair           print a one-time code for a new device. Open the app's address on that device and
                 enter the code. The code works once and expires after 10 minutes. You can also
                 allow a device or create a code in Settings → App → Devices.
  devices        list the paired devices
  devices remove <device>
                 remove a device by its name, its ID or the start of its ID. Its key no longer
                 works, and its open windows close.

Search the app's guide:
  guide <words>  print the parts of the guide that contain the words. Without words, print the
                 topics. Example: omp-app guide queue a message

Update a Workbench thread when a job ends:
  thread <thread id> [--step <name or number>] [--text <words>] [--kind <kind>] [--title <name>]
         [--eta <time>] [--close]
                 complete a step, post a text, set the kind (bug, feature, task or question), rename
                 the thread, set the expected time (+90m, +2h, +3d, an ISO time with its zone, or
                 none), or close the thread. Use at least one option.
                 Example: bash release.sh && omp-app thread <thread id> --step Release --close

Start a job of an agent from a program:
  agent wake <agent> --from <name> <text>
                 enter the agent's name or ID. --from is the name of the program, which must be
                 listed under Triggers on the agent's page. Use - as the text to read it from a
                 pipe. The same text from the same program within one hour starts only one job.
                 Example: df -h | omp-app agent wake keeper --from disk -

Keep a program running for hours or days. It continues after the chat's turn and after a restart of
the computer or the app (Settings → App → Watches):
  watch add <name> --for "<what for>" [--thread <thread id>] [--until <time>] [--every <time>]
            [--keep] [--replace] -- <command> [<argument> ...]
                 run the command in this folder. When it ends, its last lines are posted to the
                 thread and sent to the thread's chat.
                 --until stops it at a time ("+3d", or a time with its zone).
                 --every repeats it (30s, 10m, 6h) until it ends without an error, which means that
                 it found something.
                 --keep restarts it each time it ends.
                 The command receives only the folder and PATH of this shell.
                 Example: omp-app watch add nc-cert --for "the new certificate" --every 10m
                 --thread <thread id> -- bash -c 'curl -sf https://example.com >/dev/null'
  watch list     list the watches with their status
  watch stop <name>
                 stop a watch and remove it from the list

Access to a linked computer for the chat that runs it, asked once for a whole job (Agent access):
  access ask <computer> --for <time> [--folder <path> [--write]]... [--sudo <time>]
             --why "<one line>" [--thread <thread id>]
                 asks the computer's owner for all of it at once: a time (30m, 1h, 8h at most), up to
                 6 folders of theirs ('~/<folder>' or a full path, to read, or with --write after it
                 to change too), and sudo (30m at most). Ends with 0 and prints where the folders are
                 when all of it is allowed already; with 3 when the owner was asked: the answer comes
                 into the chat as a notice. A new request takes the place of the chat's last one for
                 that computer. --thread adds a question to that Workbench thread, which the app
                 settles itself; for example: omp-app access ask laptop --for 1h --folder '~/app'
                 --write --why "fix the build there"
  access status [<computer>]
                 what this chat may use, where and until when
  access done [<computer>]
                 ends this chat's access: its sessions, folders and sudo there end with it
  access withdraw <computer>
                 takes this chat's open request back

Your own browser for the app's chats, from the computer it runs on (Browser panel → Your own
browser, with omp's relay extension in that browser):
  relay <app address>
                 carry the relay extension's connection to the app at that address (its https
                 address, or http://127.0.0.1:<port> on the same computer): listens on this
                 computer's 127.0.0.1:9224 (--port sets another) while it runs. The first time it
                 pairs as a device with a one-time code (--code, or it asks); the desktop app runs
                 it by itself.

The app's link (the address with #token=) works only on this computer. It stays the same when the app
restarts. All other devices must be paired.

Manage secrets for omp's Hide Secrets. Agents see them only as placeholders. You can also manage them
in the app, in Settings → Providers → Secrets:
  secret         list the names of the saved secrets and their placeholders
  secret add <name>
                 save a value from a pipe or the terminal (it is not displayed) as a secret, and turn
                 on Hide Secrets. Commands with the placeholder receive the value.
                 Example: openssl rand -hex 32 | omp-app secret add API_KEY
  secret add <name> --replace
                 replace the value of a saved secret
  secret remove <name>
                 remove a saved secret

Find the cause of a problem. The app's log never contains your prompts, files or keys:
  logs           print the location of the log and its last lines (--lines sets the number,
                 default 100). To use a folder that is named logs, enter ./logs.
  debug-report   create omp-app-debug-<time>.log in this folder. Attach it to a GitHub issue.

Prepare an omp update. The automatic update uses these commands, and each prints JSON:
  maintenance status
                 show the server, its omp version and health, the update hold, and each running chat
                 with its omp version and status
  maintenance hold <minutes> <reason>
                 stop queued tasks and automatic continues after a usage limit for 1 to 240
                 minutes. The hold ends automatically. Run the command again to extend it.
  maintenance release
                 end the hold
  maintenance pause
                 pause all running chats
  maintenance resume <chat id> [<chat id> ...]
                 resume these chats
  maintenance open <chat id> [<chat id> ...]
                 open these chats from their files and keep them running. Prints which chats opened,
                 and the reason for each that did not.
`;

export type LauncherArgs = {
  readonly command:
    | "run"
    | "help"
    | "version"
    | "tui"
    | "pair"
    | "devices"
    | "secret"
    | "logs"
    | "debug-report"
    | "maintenance"
    | "device-ssh"
    | "relay"
    | "guide"
    | "thread"
    | "watch"
    | "access"
    | "agent";
  readonly folder: string | undefined;
  readonly port: number | undefined;
  readonly open: boolean;
  /** For `logs`: how many lines to print. */
  readonly lines: number | undefined;
  /** For `tui`: omp's own options, everything after `--`. */
  readonly ompArgs: readonly string[];
  /** For `devices remove <device>`: the device, by its id, the start of its id, or its name. */
  readonly removeDevice: string | undefined;
  /** For `secret`: list, or add or remove one secret, by its name. */
  readonly secret?: SecretCommand;
  /** For `maintenance`: what to do to the running app for an omp update. */
  readonly maintenance?: MaintenanceCommand;
  /** For `device-ssh <alias>`: the machine an agent's ssh reaches through the app (#20). */
  readonly accessAlias?: string;
  /** For `relay <address>`: the app to carry the relay extension's connection to, and how. */
  readonly relay?: RelayCommand;
  /** For `guide <words>`: what is looked for. */
  readonly guide?: readonly string[];
  /** For `thread <id> …`: what a job tells a Workbench thread when it ends. */
  readonly thread?: ThreadHookCommand;
  /** For `agent wake <agent> …`: what a program tells an agent. */
  readonly wake?: AgentWakeCommand;
  /** For `watch add|list|stop`: what the running app is asked (`WatchCommand`). */
  readonly watch?: WatchAsked;
  /** For `access ask|status|done|withdraw`: what the running app is asked (`AccessCommand`), its chat aside. */
  readonly access?: AccessAsked;
};

/** `omp-app access …` as the app takes it (`AccessCommand`), which checks what is in it. */
export type AccessAsked =
  | { readonly action: "status" | "done"; readonly computer?: string }
  | { readonly action: "withdraw"; readonly computer: string }
  | {
      readonly action: "ask";
      readonly computer: string;
      readonly minutes: number;
      readonly folders: readonly { readonly path: string; readonly write: boolean }[];
      readonly sudoMinutes: number | null;
      readonly why: string;
      readonly thread?: string;
    };

const ACCESS_USE =
  'Use omp-app access ask <computer> --for <time> [--folder <path> [--write]]... [--sudo <time>] --why "<one line>" [--thread <thread id>], omp-app access status [<computer>], omp-app access done [<computer>], or omp-app access withdraw <computer>.';

/** `30m`, `1h`, `1h30m` as minutes; null when it is none of them. */
function minutesOf(text: string): number | null {
  const [, hours, minutes] = /^(?:([0-9]{1,3})h)?(?:([0-9]{1,3})m)?$/.exec(text) ?? [];
  const all = Number(hours ?? 0) * 60 + Number(minutes ?? 0);
  return all > 0 ? all : null;
}

/**
 * `access`'s words after the command; a message when they ask for nothing it knows. `home` is this computer's home folder:
 * what a shell makes of an unquoted `~/app`, which means the folder there.
 */
export function parseAccess(argv: readonly string[], home = homedir()): AccessAsked | string {
  const [action = "status", computer, ...rest] = argv;
  if (computer?.startsWith("-") === true) return ACCESS_USE;
  if (action === "status" || action === "done")
    return rest.length > 0
      ? ACCESS_USE
      : { action, ...(computer === undefined ? {} : { computer }) };
  if (computer === undefined) return ACCESS_USE;
  if (action === "withdraw") return rest.length > 0 ? ACCESS_USE : { action, computer };
  if (action !== "ask") return ACCESS_USE;
  const folders: { path: string; write: boolean }[] = [];
  const said = new Map<string, string>();
  for (let at = 0; at < rest.length; at += 1) {
    const flag = rest[at] ?? "";
    if (flag === "--write") {
      const folder = folders.at(-1);
      if (folder === undefined) return "--write goes after the --folder it is for.";
      folder.write = true;
    } else if (["--for", "--folder", "--sudo", "--why", "--thread"].includes(flag)) {
      at += 1;
      const value = rest[at] ?? "";
      if (value.trim() === "") return `${flag} requires a value.`;
      if (flag !== "--folder") said.set(flag.slice(2), value);
      else if (value.startsWith(`${home}/`))
        folders.push({ path: `~${value.slice(home.length)}`, write: false });
      else if (/^~?\//.test(value)) folders.push({ path: value, write: false });
      else
        return `--folder takes a full path on that computer, or '~/<folder>' in quotes for one in its owner's home, not ${value}.`;
    } else return `${flag} is no option of omp-app access ask. ${ACCESS_USE}`;
  }
  const {
    minutes: longest,
    sudoMinutes: longestSudo,
    folders: most,
    why: whyMost,
  } = ACCESS_JOB_LIMITS;
  const minutes = minutesOf(said.get("for") ?? "");
  if (minutes === null || minutes > longest)
    return `Say for how long: --for 30m, or --for 2h; ${longest / 60}h at most.`;
  const sudo = said.get("sudo");
  const sudoMinutes = sudo === undefined ? null : minutesOf(sudo);
  if (sudo !== undefined && (sudoMinutes === null || sudoMinutes > longestSudo))
    return `--sudo takes a time such as 10m, ${longestSudo}m at most.`;
  if (folders.length > most) return `At most ${most} folders can be asked for at once.`;
  const why = said.get("why")?.trim() ?? "";
  if (why === "" || why.length > whyMost)
    return `Say why in one line: --why "<one line>", ${whyMost} characters at most. The owner of the computer reads it.`;
  const thread = said.get("thread");
  return {
    action,
    computer,
    minutes,
    folders,
    sudoMinutes,
    why,
    ...(thread === undefined ? {} : { thread }),
  };
}

/** `omp-app watch …` as the app takes it (`WatchCommand`), which checks what is in it. */
export type WatchAsked =
  | { readonly action: "list" }
  | { readonly action: "stop"; readonly name: string }
  | {
      readonly action: "add";
      readonly name: string;
      readonly about: string;
      readonly argv: readonly string[];
      readonly folder: string;
      readonly path: string;
      readonly thread?: string;
      readonly until?: string;
      readonly every?: string;
      readonly keep: boolean;
      readonly replace: boolean;
    };

const WATCH_USE =
  'Use omp-app watch add <name> --for "<what for>" [--thread <id>] [--until <time>] [--every <time>] [--keep] [--replace] -- <command>, omp-app watch list, or omp-app watch stop <name>.';

/** `watch`'s words after the command; a message when they ask for nothing it knows. */
export function parseWatch(
  argv: readonly string[],
  shell: { readonly folder: string; readonly path: string },
): WatchAsked | string {
  const [action = "list", name = "", ...rest] = argv;
  if (action === "list" && argv.length <= 1) return { action };
  if (name === "" || name.startsWith("-")) return WATCH_USE;
  if (action === "stop") return rest.length === 0 ? { action, name } : WATCH_USE;
  if (action !== "add") return WATCH_USE;
  const end = rest.indexOf("--");
  const command = end === -1 ? [] : rest.slice(end + 1);
  if (command.length === 0) return `Enter the command after --. ${WATCH_USE}`;
  const said = new Map<string, string>();
  let keep = false;
  let replace = false;
  for (let at = 0; at < end; at += 1) {
    const flag = rest[at] ?? "";
    if (flag === "--keep") keep = true;
    else if (flag === "--replace") replace = true;
    else if (["--for", "--thread", "--until", "--every"].includes(flag)) {
      at += 1;
      const value = at < end ? (rest[at] ?? "") : "";
      if (value === "") return `${flag} requires a value.`;
      said.set(flag.slice(2), value);
    } else return `omp-app watch add has no option ${flag}. ${WATCH_USE}`;
  }
  const about = said.get("for");
  if (about === undefined) return `Enter a purpose with --for "<what for>".`;
  const given = (["thread", "until", "every"] as const).flatMap((key) => {
    const value = said.get(key);
    return value === undefined ? [] : [[key, value] as const];
  });
  return {
    action,
    name,
    about,
    argv: command,
    ...shell,
    keep,
    replace,
    ...Object.fromEntries(given),
  };
}

/** `omp-app agent wake <agent> --from <name> <text>`; a text of `-` is read from what comes in. */
export interface AgentWakeCommand {
  readonly agent: string;
  readonly from: string;
  readonly text: string;
}

const AGENT_WAKE_USE =
  "Use omp-app agent wake <agent> --from <name> <text>. Use - as the text to read it from a pipe.";

/** `agent`'s words after the command; a message when they do not say who wakes which agent with what. */
export function parseAgentWake(argv: readonly string[]): AgentWakeCommand | string {
  const [action, agent = "", ...rest] = argv;
  if (action !== "wake" || agent === "" || agent.startsWith("-")) return AGENT_WAKE_USE;
  let from = "";
  const words: string[] = [];
  for (let at = 0; at < rest.length; at += 1) {
    const word = rest[at] ?? "";
    if (word === "--from") {
      at += 1;
      from = rest[at] ?? "";
    } else words.push(word);
  }
  const text = words.join(" ").trim();
  return from === "" || text === "" ? AGENT_WAKE_USE : { agent, from, text };
}

/** `omp-app thread <id> [--step <name|number>] [--text <words>] [--kind <kind>] [--title <name>] [--eta <time>] [--close]`. */
export interface ThreadHookCommand {
  readonly id: string;
  readonly step?: string | number;
  readonly text?: string;
  readonly kind?: string;
  readonly title?: string;
  readonly eta?: string;
  readonly close: boolean;
}

/** `thread`'s words after the command; a message when they are not a thread and something to tell it. */
export function parseThreadHook(argv: readonly string[]): ThreadHookCommand | string {
  const id = argv[0] ?? "";
  if (id === "" || id.startsWith("-"))
    return "Enter the thread, as in omp-app thread <thread id> with --step <step>, --text <words>, --kind <kind>, --title <name>, --eta <time> or --close.";
  let step: string | number | undefined;
  let text: string | undefined;
  let kind: string | undefined;
  let title: string | undefined;
  let eta: string | undefined;
  let close = false;
  for (let at = 1; at < argv.length; at++) {
    const flag = argv[at] ?? "";
    if (flag === "--close") close = true;
    else if (["--step", "--text", "--kind", "--title", "--eta"].includes(flag)) {
      const value = argv[at + 1];
      if (value === undefined || value === "") return `${flag} requires a value.`;
      at += 1;
      if (flag === "--text") text = value;
      else if (flag === "--kind") kind = value;
      else if (flag === "--title") title = value;
      else if (flag === "--eta") eta = value;
      else step = /^[0-9]+$/.test(value) ? Number(value) : value;
    } else
      return `omp-app thread accepts --step, --text, --kind, --title, --eta and --close, not ${flag}.`;
  }
  if (
    step === undefined &&
    text === undefined &&
    kind === undefined &&
    title === undefined &&
    eta === undefined &&
    !close
  )
    return "Enter at least one of --step <step>, --text <words>, --kind <kind>, --title <name>, --eta <time> or --close.";
  return {
    id,
    close,
    ...(step === undefined ? {} : { step }),
    ...(text === undefined ? {} : { text }),
    ...(kind === undefined ? {} : { kind }),
    ...(title === undefined ? {} : { title }),
    ...(eta === undefined ? {} : { eta }),
  };
}

/** `omp-app relay <address> [--code <code>] [--port <n>]`. */
export interface RelayCommand {
  /** The app's address, as an origin: `https://…`, or `http://127.0.0.1:<port>` / `http://localhost:<port>`. */
  readonly server: string;
  /** A one-time pairing code; without one, a carrier not paired yet asks for it. */
  readonly code: string | undefined;
  /** The port omp's relay extension connects to on this computer. */
  readonly port: number;
}

export type ParsedArgs =
  | { readonly ok: true; readonly args: LauncherArgs }
  | { readonly ok: false; readonly message: string };

function parsePort(text: string): number | undefined {
  if (!/^[0-9]{1,5}$/.test(text)) return undefined;
  const port = Number(text);
  return port <= 65_535 ? port : undefined;
}

export function parseLauncherArgs(argv: readonly string[]): ParsedArgs {
  // `device-ssh <alias>`: the ProxyCommand the app's ssh config gives each enrolled machine (#20).
  if (argv[0] === "device-ssh") {
    const alias = argv[1] ?? "";
    return argv.length === 2 && AccessAlias.safeParse(alias).success
      ? { ok: true, args: { ...NO_ARGS, command: "device-ssh", accessAlias: alias } }
      : { ok: false, message: "Use omp-app device-ssh <machine>, as the app's ssh config does." };
  }
  if (argv[0] === "thread") {
    const thread = parseThreadHook(argv.slice(1));
    return typeof thread === "string"
      ? { ok: false, message: thread }
      : { ok: true, args: { ...NO_ARGS, command: "thread", thread } };
  }
  if (argv[0] === "watch") {
    const watch = parseWatch(argv.slice(1), { folder: process.cwd(), path: Bun.env.PATH ?? "" });
    return typeof watch === "string"
      ? { ok: false, message: watch }
      : { ok: true, args: { ...NO_ARGS, command: "watch", watch } };
  }
  if (argv[0] === "access") {
    const access = parseAccess(argv.slice(1));
    return typeof access === "string"
      ? { ok: false, message: access }
      : { ok: true, args: { ...NO_ARGS, command: "access", access } };
  }
  if (argv[0] === "agent") {
    const wake = parseAgentWake(argv.slice(1));
    return typeof wake === "string"
      ? { ok: false, message: wake }
      : { ok: true, args: { ...NO_ARGS, command: "agent", wake } };
  }
  // `pair` and `devices` take nothing else: `devices remove <device>` names one device.
  if (argv[0] === "pair") {
    return argv.length === 1
      ? { ok: true, args: { ...NO_ARGS, command: "pair" } }
      : { ok: false, message: "The pair command accepts no folder and no options." };
  }
  if (argv[0] === "devices") {
    if (argv.length === 1) return { ok: true, args: { ...NO_ARGS, command: "devices" } };
    const device = argv[2] ?? "";
    return argv[1] === "remove" && argv.length === 3 && device !== ""
      ? { ok: true, args: { ...NO_ARGS, command: "devices", removeDevice: device } }
      : { ok: false, message: "Use omp-app devices, or omp-app devices remove <device>." };
  }
  if (argv[0] === "relay") return parseRelay(argv.slice(1));
  if (argv[0] === "guide")
    return { ok: true, args: { ...NO_ARGS, command: "guide", guide: argv.slice(1) } };
  if (argv[0] === "maintenance") {
    const parsed = parseMaintenance(argv.slice(1));
    return parsed.ok
      ? { ok: true, args: { ...NO_ARGS, command: "maintenance", maintenance: parsed.command } }
      : { ok: false, message: parsed.message };
  }
  if (argv[0] === "secret") {
    const [, action = "list", name = "", ...rest] = argv;
    if (action === "list" && argv.length <= 2) {
      return { ok: true, args: { ...NO_ARGS, command: "secret", secret: { action: "list" } } };
    }
    const replace = action === "add" && rest.length === 1 && rest[0] === "--replace";
    if (
      (action === "add" || action === "remove") &&
      name !== "" &&
      (rest.length === 0 || replace)
    ) {
      if (!SecretName.safeParse(name).success) {
        return {
          ok: false,
          message: `"${name}" is not a valid name. Use letters, digits, '_', '.' and '-', and start with a letter or digit.`,
        };
      }
      const secret: SecretCommand =
        action === "add"
          ? { action, name, ...(replace ? { replace: true } : {}) }
          : { action, name };
      return { ok: true, args: { ...NO_ARGS, command: "secret", secret } };
    }
    return {
      ok: false,
      message:
        "Use omp-app secret, omp-app secret add <name> [--replace], or omp-app secret remove <name>.",
    };
  }
  let command: LauncherArgs["command"] = "run";
  let folder: string | undefined;
  let port: number | undefined;
  let open = true;
  let lines: number | undefined;
  let ompArgs: readonly string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--") {
      if (command !== "tui") {
        return { ok: false, message: "Only the tui command accepts omp's options after --." };
      }
      ompArgs = argv.slice(index + 1);
      break;
    }
    if (arg === "-h" || arg === "--help") command = "help";
    else if (arg === "-v" || arg === "--version") command = "version";
    else if (arg === "--no-open") open = false;
    else if (arg === "--lines" || arg.startsWith("--lines=")) {
      let text = arg.slice("--lines=".length);
      if (arg === "--lines") {
        index += 1;
        text = argv[index] ?? "";
      }
      lines = /^[0-9]{1,6}$/.test(text) && Number(text) > 0 ? Number(text) : undefined;
      if (lines === undefined) {
        return { ok: false, message: `--lines requires a number above 0, not "${text}".` };
      }
    } else if (arg === "--port" || arg.startsWith("--port=")) {
      let text = arg.slice("--port=".length);
      if (arg === "--port") {
        index += 1;
        text = argv[index] ?? "";
      }
      port = parsePort(text);
      if (port === undefined) {
        return { ok: false, message: `--port requires a number from 0 to 65535, not "${text}".` };
      }
    } else if (arg.startsWith("-")) {
      return { ok: false, message: `Unknown option ${arg}.` };
    } else if (index === 0 && (arg === "tui" || arg === "logs" || arg === "debug-report")) {
      command = arg;
    } else if (folder === undefined) folder = arg;
    else return { ok: false, message: "Enter only one folder." };
  }
  if (command === "tui" && (port !== undefined || !open || lines !== undefined)) {
    return {
      ok: false,
      message: "The tui command accepts a folder, then omp's own options after --.",
    };
  }
  return {
    ok: true,
    args: { command, folder, port, open, lines, ompArgs, removeDevice: undefined },
  };
}

/** The arguments of a command that takes none. */
const NO_ARGS: Omit<LauncherArgs, "command"> = {
  folder: undefined,
  port: undefined,
  open: true,
  lines: undefined,
  ompArgs: [],
  removeDevice: undefined,
};

/** The relay extension's port unless its options say another (omp's `DEFAULT_RELAY_URL`). */
const RELAY_PORT = 9224;

function parseRelay(argv: readonly string[]): ParsedArgs {
  const usage = "Use omp-app relay <app address> [--code <code>] [--port <n>].";
  let server: string | undefined;
  let code: string | undefined;
  let port = RELAY_PORT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--code" || arg === "--port") {
      const value = argv[index + 1] ?? "";
      index += 1;
      if (arg === "--code") {
        if (!/^[A-Za-z0-9-]{1,20}$/.test(value))
          return { ok: false, message: `--code requires the one-time code, not "${value}".` };
        code = value;
      } else {
        const parsed = parsePort(value);
        if (parsed === undefined || parsed === 0)
          return {
            ok: false,
            message: `--port requires a number from 1 to 65535, not "${value}".`,
          };
        port = parsed;
      }
    } else if (server === undefined && !arg.startsWith("-")) server = arg;
    else return { ok: false, message: usage };
  }
  const origin = server === undefined ? null : relayServerOrigin(server);
  if (origin === null) {
    return {
      ok: false,
      message: `${usage} The address is the app's https address, or http://127.0.0.1:<port> on the same computer.`,
    };
  }
  return {
    ok: true,
    args: { ...NO_ARGS, command: "relay", relay: { server: origin, code, port } },
  };
}

/** The app's address as an origin a carrier may use: https anywhere, plain http only to this computer. */
export function relayServerOrigin(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol === "https:") return url.origin;
  const loopback =
    url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
  return url.protocol === "http:" && loopback ? url.origin : null;
}

const InstanceSchema = z.object({
  pid: z.number().int().positive(),
  url: z.string().min(1),
  version: z.string(),
});
export type RunningInstance = z.infer<typeof InstanceSchema>;

/** Where the running instance is recorded: `$XDG_STATE_HOME/omp-app/instance.json`. */
export function instanceFile(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  return join(stateDirectory(env, home), "instance.json");
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function parseInstance(text: string): RunningInstance | null {
  try {
    const parsed = InstanceSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export interface InstanceChecks {
  readonly alive: (pid: number) => boolean;
  readonly responds: (url: string) => Promise<boolean>;
}

/**
 * The instance recorded on disk, if it is really running: its process is alive and its address
 * answers. A missing, corrupt or stale record means nothing is running.
 */
export async function readRunningInstance(
  path: string,
  checks: InstanceChecks,
): Promise<RunningInstance | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const instance = parseInstance(text);
  if (instance === null || !checks.alive(instance.pid)) return null;
  return (await checks.responds(instance.url)) ? instance : null;
}

export async function recordInstance(path: string, instance: RunningInstance): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  // The address includes the session token: keep it readable by the user only.
  await writeFile(path, JSON.stringify(instance), { mode: 0o600 });
}

/** Removes the record only if it is ours: a newer instance may have replaced it. */
export async function clearInstance(path: string, pid: number): Promise<void> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
  if (parseInstance(text)?.pid === pid) await rm(path, { force: true });
}

/**
 * Whether what this program prints is kept by the system's journal: systemd names the stream it gave the program in
 * `JOURNAL_STREAM` (device and inode); `out` is where it prints now, null when that is not known.
 */
export function printsToJournal(
  named: string | undefined,
  out: { readonly dev: number; readonly ino: number } | null,
): boolean {
  return named !== undefined && out !== null && named === `${out.dev}:${out.ino}`;
}

/**
 * The address that opens a running app: its launch link (`…/#token=…`), with the folder to open it on (an absolute
 * path) added to the fragment when there is one. The page reads the folder once when it loads (`launch/token.ts`).
 */
export function launchAddress(link: string, folder: string | undefined): string {
  return folder === undefined ? link : `${link}&folder=${encodeURIComponent(folder)}`;
}

/**
 * The link to start the browser with: a ticket stands in the token's place, as every account of the computer can read a
 * program's arguments. An app from before tickets that still runs is opened with its link as it is; null when the app
 * does not answer, as its token is not worth a guess.
 */
export async function linkForBrowser(link: string): Promise<string | null> {
  const url = new URL(link);
  const params = new URLSearchParams(url.hash.slice(1));
  let answer: Response;
  try {
    answer = await fetch(new URL(LAUNCH_TICKET_PATH, url.origin), {
      method: "POST",
      headers: { authorization: `Bearer ${params.get("token") ?? ""}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return null;
  }
  if (!answer.ok) return link;
  const { ticket } = LaunchTicket.parse(await answer.json());
  params.delete("token");
  params.set("ticket", ticket);
  url.hash = params.toString();
  return url.href;
}

/**
 * The search path the chats' omp runs with, so its tools find the user's programs. A launch from the
 * desktop doesn't read the shell's start-up files, so the folders where `bun` and other user tools
 * usually live are added when they exist.
 */
export function ompSearchPath(
  home: string,
  currentPath: string | undefined,
  exists: (path: string) => boolean,
): string {
  // Entries are split by the system's separator: `:`, or `;` on Windows, where `:` is part of every `C:\…` entry.
  const parts = (currentPath ?? "").split(delimiter).filter((part) => part !== "");
  const extra = [join(home, ".bun", "bin"), join(home, ".local", "bin")].filter(
    (dir) => exists(dir) && !parts.includes(dir),
  );
  return [...parts, ...extra].join(delimiter);
}

/**
 * Whether nothing is listening on the port now. The check binds `probe` to the loopback address and
 * closes it again at once. A connection that arrives while it listens is dropped, never waited for.
 */
export function portIsFree(port: number, probe: Server = createServer()): Promise<boolean> {
  const { promise, resolve: done } = Promise.withResolvers<boolean>();
  // close() calls back only when every accepted socket has ended, so each one is dropped at once:
  // the check never waits on a client that holds its socket open.
  probe.on("connection", (socket) => socket.destroy());
  probe.once("error", () => done(false));
  probe.listen(port, "127.0.0.1", () => probe.close(() => done(true)));
  return promise;
}

/** Bun's error for a port that something else listens on: "Failed to start server. Is port N in use?", code EADDRINUSE. */
export function isPortTaken(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EADDRINUSE";
}

/** The server's start failed on a taken port and no instance of the app appeared in time: nothing to attach to. */
export class PortTakenError extends Error {
  constructor(readonly port: number) {
    super(
      `another program took port ${port} while ${brand.name} was starting. Start ${brand.name} again.`,
    );
    this.name = "PortTakenError";
  }
}

/** What a start came to: the server this process started, or the instance that was already running. */
export type StartResult<S> = { readonly server: S } | { readonly running: RunningInstance };

/** Time for `startOrAttach`'s wait; a test passes its own so the wait costs nothing. */
export interface Clock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  sleep: (ms) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, ms);
    return promise;
  },
};

/** How often, and for how long, a start that lost the port looks for the winner's record. */
export const ATTACH_POLL_MS = 100;
export const ATTACH_WAIT_MS = 3_000;

/**
 * Starts the server. The server downloads the pinned omp before it listens and is recorded only after it listens,
 * so a second start in that time sees neither a record nor a taken port, and its bind then fails. When the bind
 * fails because the port is taken, the winner writes its record right after it binds, so the record is read every
 * `ATTACH_POLL_MS` for up to `ATTACH_WAIT_MS`: the first running instance it names is returned for the caller to
 * attach to; with none by then, `PortTakenError`. Any other failure to start is thrown unchanged.
 */
export async function startOrAttach<S>(options: {
  readonly port: number;
  readonly start: () => Promise<S>;
  readonly readRunning: () => Promise<RunningInstance | null>;
  readonly clock?: Clock;
}): Promise<StartResult<S>> {
  try {
    return { server: await options.start() };
  } catch (error) {
    if (!isPortTaken(error)) throw error;
    const clock = options.clock ?? REAL_CLOCK;
    const deadline = clock.now() + ATTACH_WAIT_MS;
    for (;;) {
      const running = await options.readRunning();
      if (running !== null) return { running };
      if (clock.now() >= deadline) throw new PortTakenError(options.port);
      await clock.sleep(ATTACH_POLL_MS);
    }
  }
}

/**
 * One chat's bug must not end every open chat: an unhandled promise rejection otherwise ends the
 * server process (a crash in the gateway did exactly that). The error is logged in full, never
 * hidden, and the server keeps running. Returns a function that removes the handler.
 */
export function installUnhandledRejectionLogger(log: (message: string) => void): () => void {
  const handler = (reason: unknown) => {
    const detail = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
    log(`omp-app: an unexpected error occurred, but the app continues to run.\n${detail}`);
  };
  process.on("unhandledRejection", handler);
  return () => {
    process.off("unhandledRejection", handler);
  };
}
