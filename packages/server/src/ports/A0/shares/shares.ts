import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { homedir, networkInterfaces } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  AppFailure,
  DEVICE_COOKIE,
  type FolderPath,
  type ListeningService,
  SHARE_IDLE_MS,
  Share,
  type SharesList,
  SharesPort,
  type SharesSettings,
  type StreamKey,
  streamKey,
  type ThreadId,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { z } from "zod";
import type { DevicePairing } from "../../../devices";
import type { Logger } from "../../../logging";
import { readKeptList, replaceFile, writeKept } from "../../../modules/A1/fs";
import type { PortHandlerContext, PortRegistration } from "../../../registry/ports";
import { type Gate, type GateTarget, openGate } from "./gate";
import { listeningSignature } from "./listening";
import { type ChatHost, listServices } from "./services";

/**
 * A chat's service is shared by itself once it has listened this long, and a share ends once its service has been gone
 * this long (#2836): services that came and went every 2 s made and ended about 400 shares in 14 minutes, each a row
 * that appeared and vanished, and a share opened a moment after its service went had ended.
 */
export const SHARE_AFTER_MS = 5_000;
export const END_AFTER_MS = 10_000;

/**
 * A chat that tests servers of its own starts and stops them by the dozen (42 shares in four minutes, each a row in the
 * chat, Dec 25). So a chat has at most this many services shared by themselves at once, and once this many of its ports
 * were each gone within `BRIEF_MS`, a new one is shared by itself only after it has listened that long. Ports lists every
 * one all the same, with Share.
 */
export const BY_THEMSELVES_AT_ONCE = 3;
export const BRIEF_MS = 10 * 60_000;
/** A chat is known for such services this long after the last of them. */
export const BRIEF_KNOWN_MS = 24 * 60 * 60_000;

/**
 * The ports a debugger listens on unless told otherwise: Go's Delve (2345), Java's JDWP as most tools set it (5005),
 * Python's debugpy (5678), Chrome's remote debugging (9222) and Node's inspector (9229). Whoever reaches one runs code on
 * this machine, so a chat's debugger is never shared by itself; it can still be shared by hand.
 */
export const DEBUGGER_PORTS: ReadonlySet<number> = new Set([2345, 5005, 5678, 9222, 9229]);

/** The ports Linux hands out to a program that asks for any free one, as `/proc` gives them; else Linux's default. */
export function randomPortRange(proc = "/proc"): { readonly low: number; readonly high: number } {
  try {
    const [low, high] = readFileSync(join(proc, "sys/net/ipv4/ip_local_port_range"), "utf8")
      .trim()
      .split(/\s+/)
      .map(Number);
    if (low !== undefined && high !== undefined && Number.isInteger(low) && Number.isInteger(high))
      return { low, high };
  } catch {
    // No such file: not Linux, or no /proc.
  }
  return { low: 32_768, high: 60_999 };
}

export interface SharesPortContext {
  readonly pairing: Pick<DevicePairing, "store" | "connections">;
  /** Publishes an event into the replay hub. */
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  /** The chats' host processes: what one starts is that chat's. */
  readonly chats: () => readonly ChatHost[];
  /** The app server's own port: never a service. */
  readonly appPort: () => number | undefined;
  /** The machine's address that shares open at: by default its Tailscale address, when it has one. */
  readonly address?: () => string | null;
  readonly logger?: Logger;
  /** How often the listening sockets are looked at. */
  readonly pollMs?: number;
  readonly now?: () => number;
  /** For tests: the services and their signature, instead of the machine's. */
  readonly readServices?: () => Promise<ListeningService[]>;
  readonly signature?: () => Promise<string>;
  /** omp's statistics page, started when first asked (#2836 D6); absent: this server does not run it. */
  readonly stats?: { readonly start: () => Promise<number> };
  /** For tests: the range random ports are handed out of, instead of the machine's. */
  readonly randomPorts?: { readonly low: number; readonly high: number };
  /** Where the sharing setting is kept (`shares-settings.json` in the app's data folder); absent: on, not kept. */
  readonly settingsFile?: string;
  /** Where the open shares are kept over a start of the server (`shares.json` there); absent: they end with it. */
  readonly keptFile?: string;
  /** The person's home folder; this account's own unless given (tests). */
  readonly home?: string;
}

/** How often a share's last use is kept, while it is used. */
const KEEP_USE_EVERY_MS = 10 * 60_000;

/** An open share as it is kept over a start of the server: at the same address, for the devices signed in to it. */
const KeptShare = z.object({
  share: Share,
  gatePort: z.number().int(),
  startedAt: z.number().nullable(),
  signedIn: z.array(
    z.object({
      hash: z.string(),
      deviceId: z.string().nullable(),
      deviceName: z.string(),
      address: z.string().nullable().default(null),
    }),
  ),
});
type KeptShare = z.infer<typeof KeptShare>;

/** The machine's Tailscale address: an IPv4 address in 100.64.0.0/10. */
export function tailnetAddress(): string | null {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4") continue;
      const [first, second] = entry.address.split(".").map(Number);
      if (first === 100 && second !== undefined && second >= 64 && second <= 127)
        return entry.address;
    }
  }
  return null;
}

const failure = (
  code: "not_found" | "invalid_args" | "permission" | "unavailable",
  message: string,
) => new AppFailure({ code, message, retryable: false });

interface Held {
  readonly share: Share;
  readonly gate: Gate;
  /** The address the gate listens at: with its port, a socket of the app's own. */
  readonly address: string;
  /** A service's start, so a service stopped by hand is not shared again by itself while it runs. */
  readonly startedAt: number | null;
}

/**
 * Whether a chat's service is shared by itself, from `shares-settings.json` (`{ version: 1, autoShare }`): on when the
 * file is absent or unreadable, as before the setting.
 */
async function readAutoShare(file: string | undefined): Promise<boolean> {
  if (file === undefined) return true;
  try {
    const saved = JSON.parse(await readFile(file, "utf8")) as {
      version?: unknown;
      autoShare?: unknown;
    };
    return !(saved.version === 1 && saved.autoShare === false);
  } catch {
    return true;
  }
}

/** Writes the setting whole, through a file of its own beside it, so nothing reads half of one. */
async function writeAutoShare(file: string, autoShare: boolean): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ version: 1, autoShare })}\n`);
  await replaceFile(temporary, file);
}

export interface SharesRuntime {
  readonly registration: PortRegistration;
  /** Looks at the listening sockets now (what the timer does). */
  poll(): Promise<void>;
  stop(): void;
}

/**
 * The services and pages open to the paired devices (#2788). A service a chat starts on a port someone picked (a dev
 * server's 3000, 5173, 8080) is shared by itself and the chat is told; one on a port the system handed out at random
 * (test servers, editors' and tools' own ports) or a debugger's is listed only, as any other service, and shared when
 * someone asks. A share ends when its service stops, when it is stopped, or after 12 hours unused; a device removed from
 * the paired devices loses its sessions on every share.
 */
export function createSharesRuntime(context: SharesPortContext): SharesRuntime {
  const now = context.now ?? Date.now;
  const address = context.address ?? tailnetAddress;
  const random = context.randomPorts ?? randomPortRange();
  /** A chat's service shared by itself: its port was picked, not handed out at random, and is no debugger's. */
  const opensByItself = (port: number): boolean =>
    !DEBUGGER_PORTS.has(port) && (port < random.low || port > random.high);
  /** Whether a chat's service is shared by itself at all (`settings`); the poll waits for its file to be read. */
  let autoShare = true;
  const settingsRead = readAutoShare(context.settingsFile).then((value) => {
    autoShare = value;
  });
  const held = new Map<string, Held>();
  /** Services stopped by hand, by port and start: not shared again by themselves. */
  const stoppedByHand = new Set<string>();
  /** A chat's service not shared yet, by port and start: when it is, if it still listens. */
  const sharedAt = new Map<string, number>();
  /** By chat, its ports whose share by itself was over within `BRIEF_MS`, and when the last one of each was. */
  const brief = new Map<ThreadId, Map<number, number>>();
  /** A service share whose service is not listening, by share: since when. */
  const goneSince = new Map<string, number>();
  const changed = streamKey(SharesPort.name, "changed");
  const sharedForChat = streamKey(SharesPort.name, "sharedForChat");
  const announce = () => context.publish(changed, { at: now() });
  let closed = false;
  let keptAt = now();
  let keeping = Promise.resolve();
  /** Keeps what is open now, and which services were stopped by hand: one write after the other. */
  const keep = (): void => {
    const file = context.keptFile;
    if (file === undefined || closed) return;
    keptAt = now();
    keeping = keeping
      .then(() =>
        writeKept(file, {
          version: 1,
          shares: [...held.values()].map(
            (entry): KeptShare => ({
              share: shown(entry),
              gatePort: entry.gate.port,
              startedAt: entry.startedAt,
              signedIn: [...entry.gate.signedIn()],
            }),
          ),
          stopped: [...stoppedByHand],
        }),
      )
      .catch((error: unknown) => {
        context.logger?.warn("share.not_kept", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
  };
  /** The app's own sockets: its server's port, and each gate's address and port (a gate may take its service's number). */
  const ownSocket = (at: string, port: number): boolean =>
    port === context.appPort() ||
    [...held.values()].some((entry) => entry.address === at && entry.gate.port === port);
  const services = (): Promise<ListeningService[]> =>
    context.readServices?.() ??
    listServices({ chats: context.chats, ownPid: process.pid, ownSocket });
  const shown = (entry: Held): Share => ({
    ...entry.share,
    lastUsedAt: entry.gate.lastUsedAt(),
    openedBy: [...entry.gate.openedBy()],
  });
  const sharedPort = (port: number): Held | undefined =>
    [...held.values()].find((entry) => entry.share.kind === "service" && entry.share.port === port);
  const where = (): string => {
    const at = address();
    if (at === null)
      throw failure(
        "unavailable",
        "This server has no address for shares. Set OMP_APP_SHARE_ADDRESS to an address that your devices can reach.",
      );
    return at;
  };

  /** What a page's share serves: the file, and its own folder, which must be in the folder it was shared from. */
  const pageOf = async (
    folder: string,
    path: string,
  ): Promise<Extract<GateTarget, { kind: "page" }>> => {
    const asked = resolve(resolve(folder), path);
    if (!asked.startsWith(resolve(folder) + sep))
      throw failure("invalid_args", "This file is not in the folder.");
    // Real paths too: a folder link inside the chat's folder must not share a folder outside it.
    const root = await realpath(resolve(folder)).catch(() => null);
    const file = root === null ? null : await realpath(asked).catch(() => null);
    if (root === null || file === null) throw failure("not_found", "This file does not exist.");
    if (!file.startsWith(root + sep))
      throw failure("invalid_args", "This file is not in the folder.");
    if (!/\.html?$/i.test(file))
      throw failure("invalid_args", "Only HTML files can be opened as a page.");
    const found = await stat(file).catch(() => null);
    if (found === null || !found.isFile()) throw failure("not_found", "This file does not exist.");
    // The page's own program may read all that lies beside it, and send it where it likes.
    const home = context.home ?? homedir();
    for (const each of [home, join(home, "Downloads")])
      if ((await realpath(each).catch(() => null)) === dirname(file))
        throw failure(
          "invalid_args",
          `A page can read all files in its folder, and this page is in ${each}. Move it to its own folder first.`,
        );
    return { kind: "page", root: dirname(file), entry: basename(file) };
  };

  /** Opens a share's gate and holds it: a new one, or one from before the server was started again (`before`). */
  const hold = async (
    asked: Omit<Share, "url" | "lastUsedAt" | "openedBy">,
    target: GateTarget,
    port: number,
    startedAt: number | null,
    before?: KeptShare,
  ): Promise<Held> => {
    const at = where();
    const gate = await openGate({
      shareId: asked.id,
      address: at,
      port,
      target,
      reserved: [DEVICE_COOKIE],
      onOpened: announce,
      onSigned: keep,
      ...(before === undefined
        ? {}
        : {
            before: {
              signedIn: before.signedIn,
              openedBy: before.share.openedBy,
              usedAt: before.share.lastUsedAt,
            },
          }),
      ...(context.logger === undefined ? {} : { logger: context.logger }),
      now,
    });
    const share: Share = { ...asked, url: gate.url, lastUsedAt: now(), openedBy: [] };
    const entry: Held = { share, gate, address: at, startedAt };
    held.set(share.id, entry);
    return entry;
  };

  /**
   * The shares that were open as the server ended (an update starts it again) open again, at their addresses and for the
   * devices signed in to them: a page open on a phone goes on. A service must be the same process as then: another
   * program on its port was never shared.
   */
  const bringBack = async (): Promise<void> => {
    const file = context.keptFile;
    if (file === undefined) return;
    const { entries } = await readKeptList(
      file,
      "shares",
      (entry) => KeptShare.safeParse(entry).data,
    );
    const stopped = await readKeptList(file, "stopped", (key) =>
      typeof key === "string" ? key : undefined,
    );
    if (entries.length + stopped.entries.length === 0) return;
    const listed = await services();
    for (const { port, startedAt } of listed) {
      const key = `${port}:${startedAt}`;
      if (stopped.entries.includes(key)) stoppedByHand.add(key);
    }
    if (address() === null) return;
    const paired = new Set(context.pairing.store.list().map(({ id }) => id));
    for (const kept of entries) {
      const { share, startedAt } = kept;
      if (now() - share.lastUsedAt > SHARE_IDLE_MS) continue;
      const service = listed.find(
        (each) => each.port === share.port && each.startedAt === startedAt && !each.neverShare,
      );
      const target =
        share.kind === "page"
          ? await pageOf(share.folder ?? "", share.path ?? "").catch(() => null)
          : service === undefined || startedAt === null
            ? null
            : ({ kind: "service", port: service.port, address: service.address } as const);
      if (target === null) continue;
      const signedIn = kept.signedIn.filter(
        ({ deviceId }) => deviceId === null || paired.has(deviceId),
      );
      const { url: _url, lastUsedAt: _used, openedBy: _by, ...asked } = share;
      const entry = await hold(asked, target, kept.gatePort, startedAt, { ...kept, signedIn });
      context.logger?.info("share.brought_back", { share: share.id, at_port: entry.gate.port });
    }
    if (held.size > 0) announce();
    keep();
  };
  const broughtBack = bringBack().catch((error: unknown) => {
    context.logger?.warn("share.not_brought_back", {
      error: error instanceof Error ? error.message : String(error),
    });
  });

  const shareService = async (service: ListeningService, automatic: boolean): Promise<Held> => {
    const existing = sharedPort(service.port);
    if (existing !== undefined) return existing;
    const entry = await hold(
      {
        id: randomUUID(),
        kind: "service",
        port: service.port,
        folder: null,
        path: null,
        automatic,
        threadId: service.threadId,
        createdAt: now(),
      },
      { kind: "service", port: service.port, address: service.address },
      service.port,
      service.startedAt,
    );
    context.logger?.info("share.created", {
      share: entry.share.id,
      port: service.port,
      at_port: entry.gate.port,
      program: service.program ?? "unknown",
      automatic: automatic ? 1 : 0,
    });
    announce();
    keep();
    return entry;
  };

  const end = (id: string, reason: string): Held | undefined => {
    goneSince.delete(id);
    const entry = held.get(id);
    if (entry === undefined) return undefined;
    entry.gate.stop();
    held.delete(id);
    context.logger?.info("share.ended", { share: id, reason });
    announce();
    keep();
    return entry;
  };

  /** How long a chat's service listens before it is shared by itself: longer in a chat known for brief ones. */
  const shareAfter = (chat: ThreadId): number => {
    const ports = brief.get(chat);
    if (ports === undefined) return SHARE_AFTER_MS;
    for (const [port, at] of ports) if (now() - at > BRIEF_KNOWN_MS) ports.delete(port);
    return ports.size < BY_THEMSELVES_AT_ONCE ? SHARE_AFTER_MS : BRIEF_MS;
  };
  /** A share ended as its service stopped: one by itself that was brief is its chat's habit. */
  const stoppedBriefly = ({ share }: Held): void => {
    if (!share.automatic || share.threadId === null || share.port === null) return;
    if (now() - share.createdAt > BRIEF_MS) return;
    const ports = brief.get(share.threadId) ?? new Map<number, number>();
    brief.set(share.threadId, ports.set(share.port, now()));
  };
  const byThemselves = (chat: ThreadId): number =>
    [...held.values()].filter(({ share }) => share.automatic && share.threadId === chat).length;

  let signature: string | null = null;
  let polling = false;
  const poll = async (): Promise<void> => {
    if (polling) return;
    polling = true;
    try {
      await settingsRead;
      await broughtBack;
      for (const entry of [...held.values()])
        if (now() - entry.gate.lastUsedAt() > SHARE_IDLE_MS)
          end(entry.share.id, "unused for 12 hours");
      // The last use counts over a start of the server too.
      if (
        now() - keptAt > KEEP_USE_EVERY_MS &&
        [...held.values()].some((entry) => entry.gate.lastUsedAt() > keptAt)
      )
        keep();
      const next = await (context.signature?.() ?? listeningSignature());
      // The sockets as they were, and nothing whose time has come: nothing to look at.
      const moved = next !== signature;
      const due = Math.min(
        ...sharedAt.values(),
        ...[...goneSince.values()].map((since) => since + END_AFTER_MS),
      );
      if (!moved && now() < due) return;
      signature = next;
      const listed = await services();
      const byPort = new Map(listed.map((service) => [service.port, service]));
      for (const entry of [...held.values()]) {
        if (entry.share.kind !== "service" || entry.share.port === null) continue;
        const its = byPort.get(entry.share.port);
        if (its?.neverShare) {
          end(entry.share.id, "a program that is never shared took its port");
          continue;
        }
        if (its !== undefined) {
          goneSince.delete(entry.share.id);
          continue;
        }
        const since = goneSince.get(entry.share.id) ?? now();
        goneSince.set(entry.share.id, since);
        if (now() - since < END_AFTER_MS) continue;
        stoppedBriefly(entry);
        end(entry.share.id, "the service stopped");
      }
      const waiting = new Set<string>();
      for (const service of listed) {
        if (
          service.threadId === null ||
          service.neverShare ||
          !autoShare ||
          !opensByItself(service.port) ||
          sharedPort(service.port) !== undefined
        )
          continue;
        const key = `${service.port}:${service.startedAt}`;
        if (stoppedByHand.has(key) || address() === null) continue;
        if (byThemselves(service.threadId) >= BY_THEMSELVES_AT_ONCE) continue;
        const at = sharedAt.get(key) ?? now() + shareAfter(service.threadId);
        if (now() < at) {
          sharedAt.set(key, at);
          waiting.add(key);
          continue;
        }
        sharedAt.delete(key);
        const entry = await shareService(service, true);
        context.publish(sharedForChat, {
          threadId: service.threadId,
          share: shown(entry),
          program: service.program,
        });
      }
      // A service gone before its time came is forgotten.
      for (const key of [...sharedAt.keys()]) if (!waiting.has(key)) sharedAt.delete(key);
      if (moved) announce();
    } catch (error) {
      context.logger?.warn("share.poll_failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      polling = false;
    }
  };
  const timer = setInterval(() => void poll(), context.pollMs ?? 2_000);
  const forgetRemoved = context.pairing.store.onRemoved((deviceId) => {
    for (const entry of held.values()) entry.gate.forget(deviceId);
    keep();
  });

  const handlers = {
    list: async (): Promise<SharesList> => {
      await broughtBack;
      return {
        services: await services(),
        shares: [...held.values()].map(shown),
        address: address(),
      };
    },
    share: async (args: unknown): Promise<Share> => {
      await broughtBack;
      const { port } = args as { port: number };
      const service = (await services()).find((candidate) => candidate.port === port);
      if (service === undefined)
        throw failure("not_found", `No service is running on port ${port}.`);
      if (service.neverShare)
        throw failure(
          "permission",
          `${service.program ?? "This program"} on port ${port} is on the never-share list and cannot be shared.`,
        );
      return shown(await shareService(service, false));
    },
    shareStats: async (): Promise<Share> => {
      const stats = context.stats;
      if (stats === undefined)
        throw failure("unavailable", "omp's statistics page is not available on this server.");
      await broughtBack;
      const port = await stats.start().catch((error: unknown) => {
        throw failure("unavailable", error instanceof Error ? error.message : String(error));
      });
      // omp names its page as it starts listening; the machine's sockets show it a moment later.
      for (let tries = 0; tries < 20; tries += 1) {
        const service = (await services()).find((candidate) => candidate.port === port);
        if (service !== undefined) return shown(await shareService(service, false));
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return shown(
        await shareService(
          {
            port,
            address: "127.0.0.1",
            program: "omp",
            command: "omp stats",
            startedAt: null,
            threadId: null,
            neverShare: false,
          },
          false,
        ),
      );
    },
    sharePage: async (args: unknown): Promise<Share> => {
      const { folder, path } = args as { folder: FolderPath; path: WorkspaceRelativePath };
      await broughtBack;
      const target = await pageOf(folder, path);
      const asked = resolve(resolve(folder), path);
      const existing = [...held.values()].find(
        (entry) =>
          entry.share.kind === "page" &&
          entry.share.folder !== null &&
          entry.share.path !== null &&
          resolve(entry.share.folder, entry.share.path) === asked,
      );
      if (existing !== undefined) return shown(existing);
      const entry = await hold(
        {
          id: randomUUID(),
          kind: "page",
          port: null,
          folder,
          path,
          automatic: false,
          threadId: null,
          createdAt: now(),
        },
        target,
        0,
        null,
      );
      context.logger?.info("share.created", {
        share: entry.share.id,
        page: target.entry,
        at_port: entry.gate.port,
      });
      announce();
      keep();
      return shown(entry);
    },
    open: async (args: unknown, call: PortHandlerContext): Promise<{ url: string }> => {
      const { id } = args as { id: string };
      await broughtBack;
      const entry = held.get(id);
      if (entry === undefined) throw failure("not_found", "This share has ended.");
      const deviceId = context.pairing.connections.deviceOf(call.connectionId);
      // Said in "Opened on …": a paired device by its name; the app's own computer and a device no longer listed as words.
      const name =
        deviceId === null
          ? "this computer"
          : (context.pairing.store.list().find((device) => device.id === deviceId)?.name ??
            "a paired device");
      return { url: entry.gate.ticket(deviceId, name) };
    },
    stop: async (args: unknown): Promise<null> => {
      const { id } = args as { id: string };
      await broughtBack;
      const entry = end(id, "stopped");
      if (entry === undefined) throw failure("not_found", "This share has ended.");
      if (entry.share.port !== null) stoppedByHand.add(`${entry.share.port}:${entry.startedAt}`);
      keep();
      return null;
    },
    settings: async (): Promise<SharesSettings> => {
      await settingsRead;
      return { autoShare };
    },
    setSettings: async (args: unknown): Promise<SharesSettings> => {
      const next = (args as SharesSettings).autoShare;
      await settingsRead;
      if (context.settingsFile !== undefined) await writeAutoShare(context.settingsFile, next);
      autoShare = next;
      context.logger?.info("share.settings", { auto_share: next ? 1 : 0 });
      announce();
      return { autoShare };
    },
  };

  return {
    registration: { port: SharesPort, context, handlers },
    poll,
    stop() {
      // What is kept stays as it is: these are open again with the next server.
      closed = true;
      clearInterval(timer);
      forgetRemoved();
      for (const entry of held.values()) entry.gate.stop();
      held.clear();
    },
  };
}
