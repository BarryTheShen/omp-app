/**
 * Sets the look every device shares (`A1.appLookStore`) on the throwaway server, as Settings → App → Look on a device
 * on Every device does, for the UI test of the desktop app following it live. Run on the server's own computer: it
 * signs in as the server's own page does, with the link in its instance record (`omp-app maintenance` does the same).
 * Bundled first, so it runs on a plain Bun without the repository (from a folder whose `node_modules/@omp-app` links
 * the workspace's packages, such as `packages/server/node_modules/@omp-app`: the install keeps them per package):
 *
 *   bun build set-look.ts --target bun --outfile set-look.js
 *   bun set-look.js <instance.json> '{"themeMode":"light","groupTools":false}'
 *
 * pair-and-list.sh runs it when this folder holds set-look.js, the server's `bun` and its `instance.json`.
 */
import { createAppClient, type WebSocketLike } from "@omp-app/client";
import { AppLookStore } from "@omp-app/contracts";

const [record, values] = process.argv.slice(2);
if (record === undefined || values === undefined) {
  console.error("Use: set-look.js <instance.json> '<look JSON>'");
  process.exit(2);
}
const link = new URL((await Bun.file(record).json()).url as string);
const token = new URLSearchParams(link.hash.slice(1)).get("token") ?? "";
const socket = new URL("/ws", link.origin);
socket.protocol = link.protocol === "https:" ? "wss:" : "ws:";
const client = createAppClient({
  url: socket.toString(),
  token,
  clientName: "qt ui test",
  // The server takes a socket from its own pages' origin only.
  webSocketFactory: (url, protocols) =>
    new WebSocket(url, {
      headers: { origin: link.origin },
      ...(protocols === undefined ? {} : { protocols: [...protocols] }),
    }) as unknown as WebSocketLike,
});
try {
  const store = client.port(AppLookStore);
  const now = await store.read({});
  const set = await store.set({ look: JSON.parse(values), expectedRevision: now.revision });
  console.log(`look ${JSON.stringify(set.look)}`);
} finally {
  client.dispose();
}
