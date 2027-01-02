/**
 * The chat host program (SDK plan H5.1): the app's own entry. `scripts/build-chat-host.ts` compiles it with omp's build
 * settings; from source it runs as `bun packages/server/src/chat-host/main.ts`.
 *
 * - `__omp_app_chat [omp's launch flags]` runs one chat on omp's SDK, speaking the app's protocol on stdin and stdout
 *   (`chat.ts`).
 * - `__omp_app_pi` runs one chat on pi, the other program for the app's chats, with nothing of omp's (`harness/pi/`).
 * - `__omp_app_leases` answers which chats a live omp holds, by omp's own lease lookup (`leases.ts`), for the server.
 * - `__omp_app_mcp` runs the person's MCP servers for the chats of other harnesses (`mcp-servers.ts`), for the server.
 * - `__omp_app_wall <file> <command>` keeps the wall around an agent's chat, which it runs (`omp-host/wall-keeper.ts`).
 * - `__omp_app_browser <port>` is the native host of omp's extension in a browser, for the relay that listens on a port.
 * - `__omp_app_extension` prints that extension (`extension.ts`), for the server.
 * - Every other argument list goes to omp's own command line, unchanged. omp's worker threads and worker subprocesses
 *   re-enter this program with their selectors (`Bun.main`; omp 18.12.6 `subprocess/worker-client.ts:169-178`), and
 *   `--version`, `--smoke-test`, `models`, `usage`, `config`, a bare start (omp's terminal UI) and `--mode rpc-ui` run as
 *   in omp's own binary.
 *
 * omp's `cli.ts` runs itself when it is loaded in a compiled program (`PI_COMPILED`) or in a worker thread
 * (`cli.ts:583-601`), and declares the program as its worker host there (`cli.ts:497`). From source on the main thread it
 * does neither, so this entry does both, as `cli.ts` does when it is the entry itself.
 *
 * `cli.ts` is loaded synchronously (`require`, through `omp-cli.ts`), inside this module's own evaluation, as when it is
 * the entry: a worker thread's first messages are delivered once its entry module has evaluated, and omp installs their
 * buffer in that synchronous step (`cli.ts:197-219`, `:499-503`); a dynamic `import()` would let them through first.
 * Worker subprocesses likewise get their message handler before anything awaits (`cli.ts:244-259`).
 *
 * No top-level await: omp's bytecode builds fail on it (`cli.ts:572-573`).
 */

import { declareWorkerHostEntry } from "@oh-my-pi/pi-utils/worker-host";
import {
  CHAT_HOST_BROWSER_ARG,
  CHAT_HOST_CHAT_ARG,
  CHAT_HOST_EXTENSION_ARG,
  CHAT_HOST_LEASES_ARG,
  CHAT_HOST_MCP_ARG,
  CHAT_HOST_PI_ARG,
  CHAT_HOST_WALL_ARG,
} from "@omp-app/contracts/chat-host/args";
import { returnFreedMemory } from "./freed-memory";

const argv = process.argv.slice(2);

if (Bun.isMainThread && argv[0] === CHAT_HOST_CHAT_ARG) {
  // Before omp's native parts take their first memory.
  returnFreedMemory();
  // omp's workers (eval, browser tabs, stats) re-enter this program; without a declared host they run inline, and each
  // chat would launch its own browser instead of the shared one (`tools/browser/registry.ts:222-230`).
  declareWorkerHostEntry();
  void import("./chat").then(({ runChat }) => runChat(argv.slice(1)));
} else if (Bun.isMainThread && argv[0] === CHAT_HOST_PI_ARG) {
  // Its arguments are where those of a program of its own would be, as it has them from source.
  process.argv.splice(2, 1);
  void import("../harness/pi/compiled");
} else if (Bun.isMainThread && argv[0] === CHAT_HOST_LEASES_ARG) {
  // omp asks its daemon from a worker thread that re-enters this program.
  declareWorkerHostEntry();
  void import("./leases").then(({ runLeases }) => runLeases());
} else if (Bun.isMainThread && argv[0] === CHAT_HOST_MCP_ARG) {
  returnFreedMemory();
  declareWorkerHostEntry();
  void import("./mcp-servers").then(({ runMcpServers }) => runMcpServers());
} else if (Bun.isMainThread && argv[0] === CHAT_HOST_WALL_ARG) {
  void import("../omp-host/wall-keeper").then(({ runKeeper }) => runKeeper(argv.slice(1)));
} else if (Bun.isMainThread && argv[0] === CHAT_HOST_BROWSER_ARG) {
  void import("@oh-my-pi/pi-coding-agent/tools/browser/relay/native-host").then(
    ({ runNativeHost }) => runNativeHost(Number(argv[1])),
  );
} else if (Bun.isMainThread && argv[0] === CHAT_HOST_EXTENSION_ARG) {
  void import("./extension").then(({ printExtension }) => printExtension());
} else if (process.env.PI_COMPILED === "true" || !Bun.isMainThread) {
  require("./omp-cli");
} else {
  declareWorkerHostEntry();
  runOmpFromSource(argv);
}

/** omp's command line from source on the main thread: what `cli.ts:583-601` does when it is the process entry. */
function runOmpFromSource(args: readonly string[]): void {
  const postmortem: typeof import("@oh-my-pi/pi-utils/postmortem") = require("@oh-my-pi/pi-utils/postmortem.js");
  postmortem.registerStdioDisconnectHandling();
  const { runCli }: typeof import("./omp-cli") = require("./omp-cli");
  const entry = runCli([...args]);
  postmortem.reportUnsettledEntry(entry, () => args[0]);
  entry.catch((error: unknown) => postmortem.fatal(error));
}
