/**
 * A chat program's link to the server: its stdin and stdout, or with `--app-host-socket=<path>` a Unix socket the server
 * connects to (D2, `socket.ts`), so that the chat can outlive the server.
 */
import { CHAT_HOST_SOCKET_ARG } from "@omp-app/contracts/chat-host/args";
import type { ChatLink } from "./frame";
import { startHandback } from "./handback";
import { linesOf } from "./input";
import { takeOverStdout } from "./output";
import { type HostSocket, openHostSocket } from "./socket";

/** How long a program on a socket waits for its server's first connection before it gives up. */
const FIRST_CONNECTION_MS = 60_000;

export interface ProgramLink extends ChatLink {
  /**
   * On a socket: the chat ends once its server has been gone for a while and nothing runs or waits in it
   * (`handback.ts`). On stdin and stdout it ends with its server. Returns what ends the rule.
   */
  readonly handBackWhenAlone: (settled: () => boolean) => () => void;
  /** Writes what is left and closes the link; false when a line could not be written. */
  readonly close: () => Promise<boolean>;
}

/**
 * The server's link, from the program's arguments, and the arguments after it; null when no server connected in time.
 * Call it before anything else in the process can write to stdout. `onBroken`: stdout takes nothing more.
 */
export async function openLink(
  args: readonly string[],
  onBroken: () => void,
): Promise<{ readonly link: ProgramLink; readonly rest: readonly string[] } | null> {
  const { socketPath, rest } = socketOf(args);
  if (socketPath === undefined) return { link: stdio(onBroken), rest };
  const socket = await openHostSocket(socketPath);
  const connected = await Promise.race([
    socket.firstConnection.then(() => true),
    Bun.sleep(FIRST_CONNECTION_MS).then(() => false),
  ]);
  if (connected) return { link: onSocket(socket), rest };
  log("chat host: no server connected to the chat's socket; ending");
  await socket.close();
  return null;
}

/**
 * The socket's path: `--app-host-socket=<path>` first among the arguments, the way the server starts a program. One that
 * an older server starts while the app is being updated gets it as `OMP_APP_HOST_SOCKET`.
 */
function socketOf(args: readonly string[]): {
  readonly socketPath: string | undefined;
  readonly rest: readonly string[];
} {
  const prefix = `${CHAT_HOST_SOCKET_ARG}=`;
  const first = args[0];
  if (first?.startsWith(prefix))
    return { socketPath: first.slice(prefix.length), rest: args.slice(1) };
  const fromEnv = process.env.OMP_APP_HOST_SOCKET;
  return { socketPath: fromEnv === "" ? undefined : fromEnv, rest: args };
}

/**
 * `OMP_APP_HANDBACK_MS`: how long a program on a socket waits for its server to come back before it hands the chat back.
 * Tests set it; otherwise two minutes (`handback.ts`).
 */
function handbackWait(): { readonly waitMs?: number } {
  const value = Number(process.env.OMP_APP_HANDBACK_MS);
  return Number.isFinite(value) && value > 0 ? { waitMs: value } : {};
}

/** For the server's stderr tail. */
function log(message: string): void {
  process.stderr.write(`${message}\n`);
}

function stdio(onBroken: () => void): ProgramLink {
  const input = Bun.stdin.stream().getReader();
  const writer = takeOverStdout((error) => {
    log(`chat host: stdout failed (${error.message}); ending the chat`);
    onBroken();
  });
  return {
    lines: linesOf(input),
    writer,
    log,
    stopInput: () => void input.cancel().catch(() => undefined),
    handBackWhenAlone: () => () => undefined,
    close: () =>
      writer.flush().then(
        () => true,
        () => false,
      ),
  };
}

/** `socket`, with its first server connected. */
function onSocket(socket: HostSocket): ProgramLink {
  const stopInput = (): void => void socket.close();
  return {
    lines: socket.lines,
    writer: socket.writer,
    log,
    stopInput,
    // The program listens once the first server is connected: every later connection is a server attaching (D2).
    onServerAttached: (listener) =>
      socket.onConnection((connected) => {
        if (connected) listener();
      }),
    attached: socket.connected,
    handBackWhenAlone: (settled) =>
      startHandback({
        link: socket,
        settled,
        handBack: () => {
          log("chat host: its server has been gone; handing the chat back");
          stopInput();
        },
        ...handbackWait(),
      }),
    close: async () => {
      await socket.writer.flush();
      await socket.close();
      return true;
    },
  };
}
