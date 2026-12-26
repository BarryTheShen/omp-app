import { type AppClient, createAppClient } from "@omp-app/client";
import {
  LAUNCH_TICKET_PATH,
  type LaunchTicket,
  LaunchTicketUsed,
  LIGHT_WANTS,
  PING_PATH,
} from "@omp-app/contracts";
import { clientTags } from "./perf/frames";
import { watchSmoothness } from "./perf/smoothness";
import { keepServerCan, keptServerCan } from "./serverCan";

/** The build this page runs: its entry script's name, which the server knows the release of. */
const RUNNING = import.meta.url.split("/").pop()?.split("?")[0] ?? "";

/** Where the tab keeps the launch token. */
const TOKEN_KEY = "omp-app.websocket-token";

/** What the address's fragment holds under a name (`#name=…`); the address then loses it. Null when it holds none. */
function takeFromAddress(name: string): string | null {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const value = params.get(name);
  if (value === null || value.length === 0) return null;
  params.delete(name);
  const rest = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}${rest.length > 0 ? `#${rest}` : ""}`,
  );
  return value;
}

function keepToken(token: string): void {
  try {
    window.sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Storage may be off; the token still works for this page.
  }
}

/**
 * The launch token for the ticket in the address (`#ticket=…`), which `omp-app` starts the browser with in the token's
 * place; null for one that was used before or is older than a minute. Undefined when the address holds none.
 */
export function tokenForTicket(): Promise<string | null> | undefined {
  const ticket = takeFromAddress("ticket");
  if (ticket === null) return undefined;
  return fetch(LAUNCH_TICKET_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticket } satisfies LaunchTicket),
  }).then(async (answer) => {
    if (answer.status === 410) return null;
    if (!answer.ok) throw new Error(`it answered ${answer.status} to its link`);
    const { token } = LaunchTicketUsed.parse(await answer.json());
    keepToken(token);
    return token;
  });
}

/**
 * The launch token: from the address (`#token=…`), which then loses it, or the one this tab kept. Null when the app was
 * opened without its link, as every device but this computer's is: it signs in with its paired key's cookie.
 */
export function readToken(): string | null {
  const fromAddress = takeFromAddress("token");
  if (fromAddress !== null) {
    keepToken(fromAddress);
    return fromAddress;
  }
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    // Storage may be off: there is no token kept.
    return null;
  }
}

/**
 * Connects with the launch link's token, or with none: a paired device signs in with its key's cookie, and a panel in
 * another app's frame with the key its host keeps (`device`).
 */
export function connect(token: string | null, device: string | null = null): AppClient {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const client = createAppClient({
    url: `${protocol}//${window.location.host}/ws`,
    ...(token === null ? {} : { token }),
    ...(device === null ? {} : { device }),
    clientName: "@omp-app/ui",
    knownCapabilities: keptServerCan(),
    wants: LIGHT_WANTS,
    clientVersion: RUNNING,
    // What the person waits for and notices, for the server's report, named by kind of page (`browser-gecko`,
    // `desktop-webkit`) and by the build that runs: a page kept open is older than its server.
    timesDevice: clientTags().join("-"),
    timesApp: RUNNING,
    ping: (signal) => fetch(PING_PATH, { cache: "no-store", signal }),
  });
  keepServerCan(client);
  // How smooth the page is, for the same alarm's report: lag spikes and their cause, scrolls, typing, clicks.
  watchSmoothness(client);
  return client;
}
