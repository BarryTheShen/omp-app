import { expect, test } from "bun:test";
import { startNativeLink } from "./native-link";

test("a link the app says nothing on any more is given up and made again; one of an older app, without beats, stays", async () => {
  for (const beats of [true, false]) {
    let links = 0;
    const app = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, server) =>
        server.upgrade(request) ? undefined : new Response(null, { status: 400 }),
      websocket: {
        open(socket) {
          links += 1;
          // Then the line is gone without a word.
          if (beats) socket.send(JSON.stringify({ t: "beat" }));
        },
        message: () => undefined,
      },
    });
    const link = startNativeLink({
      upstreamUrl: `ws://127.0.0.1:${app.port}/browser-relay`,
      connect: (url) => new WebSocket(url),
      endpoints: async () => ["http://127.0.0.1:1"],
      say: () => undefined,
      unpaired: () => undefined,
      awake: () => undefined,
      silentMs: 90,
    });
    // It looks every two seconds.
    await Bun.sleep(2_600);
    link.stop();
    app.stop(true);
    expect(links).toBe(beats ? 2 : 1);
  }
}, 20_000);
