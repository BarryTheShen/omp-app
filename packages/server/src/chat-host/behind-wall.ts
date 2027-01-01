/**
 * A chat behind an agent's wall (`agents/wall/`): its programs know the ways out as ports on their own loopback, which this
 * side leads to the sockets its keeper stands at. The chat's process does it, so the ways are there as long as the chat.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Meant, notAsMeant } from "../agents/wall/places";
import { lead } from "../agents/wall/relay";
import {
  LOGIN_PORT,
  LOGIN_SOCKET,
  MEANT_FILE,
  NET_PORT,
  NET_SOCKET,
  portOfSocket,
  WALL_VARIABLE,
} from "../agents/wall/spec";

/**
 * Opens them, when this chat is behind a wall. That wall is looked at first: another chat of an agent may have laid a link
 * in a folder's place in the moment it was built.
 */
export function openWaysOut(env: Readonly<Record<string, string | undefined>>): void {
  const run = env[WALL_VARIABLE];
  if (run === undefined || run === "") return;
  const meant: Meant = JSON.parse(readFileSync(join(run, MEANT_FILE), "utf8"));
  const wrong = notAsMeant(meant, readFileSync("/proc/self/mountinfo", "utf8"));
  if (wrong !== null)
    throw new Error(`${wrong} changed while the agent was starting. Start it again.`);
  const open = (port: number, socket: string) =>
    lead({ hostname: "127.0.0.1", port }, { unix: join(run, socket) });
  open(LOGIN_PORT, LOGIN_SOCKET);
  open(NET_PORT, NET_SOCKET);
  // The computer's own services named on the agent's page stand at the port they have outside.
  for (const socket of readdirSync(run)) {
    const port = portOfSocket(socket);
    if (port !== null) open(port, socket);
  }
}
