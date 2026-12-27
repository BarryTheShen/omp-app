import { readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { createServer } from "node:tls";

/**
 * The address people open the app at from other devices: https under a name of its own, with something in front of the
 * server that ends the TLS and passes the rest on, as Tailscale Serve and Caddy do. `run.sh` makes the name and a
 * certificate for it (`OMP_TEST_TLS`) in the test's container; without them the app is opened at this computer's own
 * address, where it does several things differently.
 */
export const FRONT = process.env.OMP_TEST_TLS;
export const NAME = "desk.test";
/** Where the name leads: an address of this computer that the server itself does not listen on. */
export const NAME_AT = "127.0.0.2";

export async function front(
  tls: string,
  listen: { host: string; port: number },
  to: number,
): Promise<{ close(): Promise<void> }> {
  const open = new Set<Socket>();
  const server = createServer(
    { key: readFileSync(join(tls, "key.pem")), cert: readFileSync(join(tls, "cert.pem")) },
    (outside) => {
      const inside = connect(to, "127.0.0.1");
      for (const [one, other] of [
        [outside, inside],
        [inside, outside],
      ] as const) {
        open.add(one);
        one.on("error", () => other.destroy());
        one.on("close", () => {
          open.delete(one);
          other.destroy();
        });
        one.pipe(other);
      }
    },
  );
  server.on("tlsClientError", () => undefined);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(listen.port, listen.host, resolve);
  });
  return {
    close: () =>
      new Promise((resolve) => {
        for (const socket of open) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
