/**
 * The app's link to its server: `@omp-app/client` as the web app uses it, signed in with the device's key (in the
 * socket's protocols) and the server's own address as the socket's Origin, which the server allows for its own pages.
 */
import { type AppClient, createAppClient, type WebSocketLike } from "@omp-app/client";
import { LIGHT_WANTS, PING_PATH } from "@omp-app/contracts";
import * as Updates from "expo-updates";
import { inflateSync, strFromU8 } from "fflate";
import { keepLastSeenIn, lastSeenVersion } from "../../ui/src/lastSeen";
import { keepServerCan, keptHarnesses, keptServerCan } from "../../ui/src/serverCan";
import { lastSeenFiles } from "./lastSeenFiles";
import type { SavedServer } from "./saved";
import { watchSmoothness } from "./smoothness";

/** The app's build and its update, whose time is its name in the server's list of updates. */
const RUNNING =
  `${Updates.runtimeVersion?.slice(0, 7) ?? "dev"} ${Updates.createdAt?.getTime() ?? ""}`.trim();

/** React Native's WebSocket takes headers as a third argument, which the DOM's type does not declare. */
type NativeWebSocket = new (
  url: string,
  protocols: readonly string[] | undefined,
  options: { headers: Record<string, string> },
) => WebSocketLike;

// An update downloaded has an id; the app as it was built has none, and is told from the next one by when that was.
lastSeenVersion(Updates.updateId ?? String(Updates.createdAt?.getTime() ?? ""));

let connectedOrigin = "";

/** The address of the server the app connected to last: where its download links are. */
export function serverOrigin(): string {
  return connectedOrigin;
}

/**
 * `behind`: a background check's own short link, neither timed nor watched. It took the counting of lag spikes over from
 * the app's own link and closed, and none was told after it until the app started again (found 2026-12-22).
 */
export function connect(server: SavedServer, behind = false): AppClient {
  connectedOrigin = server.origin;
  keepLastSeenIn(lastSeenFiles(server.origin));
  const Socket = WebSocket as unknown as NativeWebSocket;
  const client = createAppClient({
    url: `${server.origin.replace(/^http/, "ws")}/ws`,
    device: server.key,
    webSocketFactory: (url, protocols) =>
      new Socket(url, protocols, { headers: { origin: server.origin } }),
    clientName: "@omp-app/native",
    clientVersion: RUNNING,
    knownCapabilities: keptServerCan(),
    knownHarnesses: keptHarnesses() ?? [],
    wants: LIGHT_WANTS,
    // Its WebSocket (SocketRocket) has no compression: the server deflates the frames and they are inflated here.
    unpackFrames: {
      inflate: (deflated, dictionary) =>
        inflateSync(deflated, dictionary === undefined ? undefined : { dictionary }),
      text: (bytes) => strFromU8(bytes),
    },
    ...(behind
      ? {}
      : {
          // What the person waits for and notices, for the server's report, with the update that runs.
          timesDevice: "iphone",
          timesApp: RUNNING,
          // Beside the link, on iOS's own connections: any answer will do, an older server's "not found" too.
          ping: (signal) => fetch(`${server.origin}${PING_PATH}`, { cache: "no-store", signal }),
        }),
  });
  keepServerCan(client);
  if (!behind) watchSmoothness(client);
  return client;
}
