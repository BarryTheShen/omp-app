/**
 * The first argument that makes the chat host program run one chat. Every other argument list goes to omp's own command
 * line (its worker selectors, `--version`, `--smoke-test`, `models`, a bare start for its terminal UI, …).
 *
 * Kept apart from the protocol (`protocol.ts`) so the program's entry, which omp's worker threads also load, reads it
 * without loading the protocol's schemas.
 */
export const CHAT_HOST_CHAT_ARG = "__omp_app_chat";

/**
 * The first argument that makes the chat host program run one chat on pi, the other program the app has for its chats. It
 * is the same file so that the packages hold Bun once; nothing of omp's is loaded for it, so it runs where omp cannot.
 * With `--version` after it, it loads what a chat does and says pi's.
 */
export const CHAT_HOST_PI_ARG = "__omp_app_pi";

/**
 * Right after `CHAT_HOST_CHAT_ARG`, `--app-host-socket=<path>`: the Unix socket a host that outlives its server listens
 * on (D2). It is an argument, not an environment variable, so nothing the chat runs inherits it: a host started there
 * with this host's socket would delete it and take its place.
 */
export const CHAT_HOST_SOCKET_ARG = "--app-host-socket";

/**
 * The first argument that makes the chat host program answer which chats a live omp holds (omp's session leases, kept
 * by omp's daemon since 19.5.0): one JSON array of chat ids per line on stdin, one `{held, unknown}` line per request on
 * stdout, until stdin closes. The server keeps one such program while it asks.
 */
export const CHAT_HOST_LEASES_ARG = "__omp_app_leases";

/**
 * The first argument that makes the chat host program keep the wall around an agent's chat (`agents/wall/keeper.ts` in the
 * server): the wall's file follows, then the whole command of the chat that runs behind it.
 */
export const CHAT_HOST_WALL_ARG = "__omp_app_wall";

/**
 * The first argument that makes the chat host program the native host of omp's extension in a browser (the browser starts
 * it): it brings the extension's connection to what listens on the port that follows, on this computer.
 */
export const CHAT_HOST_BROWSER_ARG = "__omp_app_browser";

/** The variable that names the app's door to the person's own browser to a chat (`browser/door.ts` in the server). */
export const BROWSER_DOOR_ENV = "OMP_APP_BROWSER_DOOR";

/** The first argument that makes the chat host program print omp's extension for a browser (`BrowserExtension`). */
export const CHAT_HOST_EXTENSION_ARG = "__omp_app_extension";

/**
 * The first argument that makes the chat host program run the person's MCP servers for the chats of other harnesses than
 * omp, which has them itself: `McpProgramRequest` lines on stdin, `McpProgramLine`s on stdout, until stdin closes. The
 * server keeps one such program while there are such chats.
 */
export const CHAT_HOST_MCP_ARG = "__omp_app_mcp";
