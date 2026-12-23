import { afterAll, beforeAll, expect, test } from "bun:test";
import { Desktop, keep } from "./desktop";
import { Server, type ServerOptions } from "./server";

export interface World {
  readonly server: Server;
  readonly app: Desktop;
}

/**
 * One server and one open app for a file's checks, which use them one after another as a person's day goes. A check that
 * fails leaves a picture and the list of what was on screen (`OMP_TEST_OUT`).
 */
export function world(options: {
  readonly server?: ServerOptions;
  readonly size?: readonly [number, number];
  readonly scale?: number;
}): (name: string, check: (world: World) => Promise<void>, withinMs?: number) => void {
  let server: Server | undefined;
  let app: Desktop | undefined;
  beforeAll(async () => {
    server = await Server.start(options.server);
    app = await Desktop.open(server, options);
  }, 120_000);
  afterAll(async () => {
    await app?.quit();
    await server?.stop();
  }, 30_000);
  return (name, check, withinMs = 60_000) =>
    test(
      name,
      async () => {
        if (server === undefined || app === undefined) throw new Error("the app did not open");
        // One that crashed in the check before is that check's failure, not this one's.
        if (app.ended !== undefined) await app.start();
        const before = app.complaints().length;
        // What stood still before is not this check's.
        await app.stood();
        try {
          await check({ server, app });
          expect(app.complaints().slice(before)).toEqual([]);
        } catch (failure) {
          await keep(app, name).catch(() => undefined);
          throw failure;
        }
      },
      withinMs,
    );
}
