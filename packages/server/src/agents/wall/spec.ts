import { AgentCan } from "@omp-app/contracts";
import { z } from "zod";

/**
 * What stands inside the wall around one job's chat. The server writes it to a file beside the chat's own folder, outside
 * the wall, and the keeper (`omp-host/wall-keeper.ts`) builds the wall from it.
 */
export const WallSpec = z.object({
  /** The person's home folder: the agent finds one of its own in its place. */
  home: z.string(),
  /** omp's folder of the person's, with the login and every chat: likewise. */
  agentDir: z.string(),
  /** Where its jobs' copies of a repository lie; a wall built by a server from before has none. */
  work: z.string().optional(),
  /** Where the agent's chats work, the home folder it keeps from job to job, and what its omp keeps. */
  folder: z.string(),
  ownHome: z.string(),
  ownOmp: z.string(),
  /** What the app wrote for its chats (instructions, settings): it reads them and changes nothing there. */
  made: z.string(),
  /** Folders and files it may read, those it may change too, and the hosts it may reach. */
  reads: AgentCan.shape.reads,
  writes: AgentCan.shape.writes,
  hosts: z.array(z.string()),
  /** The folders any agent may change: a link in one of them may be an agent's. */
  changed: z.array(z.string()),
  /** What the agent is, as its page says it now, and the book of what its chats used of the models. */
  definition: z.string(),
  spent: z.string(),
});
export type WallSpec = z.infer<typeof WallSpec>;

/** The file: the wall, and what the server and the keeper know of its host that it cannot say itself. */
export const WallFile = WallSpec.extend({
  /** The host's own folder among the hosts' sockets. */
  run: z.string(),
  /** The keeper's process, once it runs: behind the wall the host has a number of its own. */
  pid: z.int().positive().optional(),
  /** The chat it was started for, once that has its id: a server that finds the host later believes it no other. */
  chat: z.string().optional(),
});
export type WallFile = z.infer<typeof WallFile>;

/**
 * In the host's own folder, which no other chat sees, beside its socket: what is to stand where behind the wall, for the
 * chat's program to compare (`places.ts`) …
 */
export const MEANT_FILE = "meant.json";
/** … its model's way out, with the login beyond it … */
export const LOGIN_SOCKET = "login.sock";
/** … the network's, to the hosts it may reach … */
export const NET_SOCKET = "net.sock";
/** … and one for each service of the person's own computer that is named (`127.0.0.1:8080`), by its port. */
export const socketOfPort = (port: number): string => `port-${port}.sock`;
export const portOfSocket = (name: string): number | null => {
  const port = /^port-(\d+)\.sock$/.exec(name)?.[1];
  return port === undefined ? null : Number(port);
};

/** The hosts the network refused it, a line each: beside the wall's file, where the agent cannot reach. */
export const refusedBeside = (wallFile: string): string => `${wallFile}.refused`;

/** The ways out as the agent's programs see them, on a loopback of their own. */
export const LOGIN_PORT = 47_801;
export const NET_PORT = 47_802;
/** The ports of the person's own computer among the hosts an agent's page names: these it reaches where they are. */
export function ownPorts(hosts: readonly string[]): readonly number[] {
  const ports = hosts.map((host) =>
    Number(/^(?:127\.0\.0\.1|localhost):(\d+)$/i.exec(host.trim())?.[1]),
  );
  return [...new Set(ports)].filter(
    (port) => port > 0 && port < 65_536 && port !== LOGIN_PORT && port !== NET_PORT,
  );
}
/** An agent that may search (`web_search`) does it by the engines that ask for no login, and reaches those two for it. */
export const SEARCH_ENGINES = ["web/keenable", "web/duckduckgo"] as const;
export const SEARCH_HOSTS = ["api.keenable.ai", "html.duckduckgo.com"] as const;
/** Names the host's own folder to the chat behind the wall, which leads the ports there. */
export const WALL_VARIABLE = "OMP_APP_WALL";
/** Names the file with an agent's instructions, for its chats: they get it in place of the notes for a person's chats. */
export const AGENT_NOTE_VARIABLE = "OMP_APP_AGENT_NOTE";
