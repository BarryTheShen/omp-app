/**
 * The app's link to its server: `@omp-app/client` as the web app uses it, signed in with the device's key (in the
 * socket's protocols) and the server's own address as the socket's Origin, which the server allows for its own pages.
 */
import { type AppClient, createAppClient, type WebSocketLike } from "@omp-app/client";
import { inflateSync, strFromU8 } from "fflate";
import { keepLastSeenIn } from "../../ui/src/lastSeen";
import { lastSeenFiles } from "./lastSeenFiles";
import type { SavedServer } from "./saved";
import { watchSmoothness } from "./smoothness";

/** React Native's WebSocket takes headers as a third argument, which the DOM's type does not declare. */
type NativeWebSocket = new (
  url: string,
  protocols: readonly string[] | undefined,
  options: { headers: Record<string, string> },
) => WebSocketLike;

let connectedOrigin = "";

/** The address of the server the app connected to last: where its download links are. */
export function serverOrigin(): string {
  return connectedOrigin;
}

export function connect(server: SavedServer): AppClient {
  connectedOrigin = server.origin;
  keepLastSeenIn(lastSeenFiles(server.origin));
  const Socket = WebSocket as unknown as NativeWebSocket;
  const client = createAppClient({
    url: `${server.origin.replace(/^http/, "ws")}/ws`,
    device: server.key,
    webSocketFactory: (url, protocols) =>
      new Socket(url, protocols, { headers: { origin: server.origin } }),
    clientName: "@omp-app/native",
    // Every call timed for the server's slow-load alarm.
    timesDevice: "iphone",
    // Its WebSocket (SocketRocket) has no compression: the server deflates larger frames and they are inflated here.
    inflateFrames: (deflated) => strFromU8(inflateSync(deflated)),
  });
  // How smooth the app is, for the same alarm's report: lag spikes and their cause, scrolls, typing, taps.
  watchSmoothness(client);
  return client;
}
