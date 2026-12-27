import { afterAll, beforeAll, expect, test } from "bun:test";
import { Desktop, keep } from "./desktop";
import { lineTo, type OverLine, USUAL } from "./line";
import { PATIENCE, Server, type ServerOptions } from "./server";

export interface World {
  readonly server: Server;
  readonly app: Desktop;
}

/**
 * One server and one open app for a file's checks, which use them one after another as a person's day goes. A check that
 * fails leaves a picture and the list of what was on screen (`OMP_TEST_OUT`). `OMP_TEST_LINE` puts them on a bad line.
 */
export function world(options: {
  readonly server?: ServerOptions;
  readonly size?: readonly [number, number];
  readonly scale?: number;
}): (name: string, check: (world: World) => Promise<void>, withinMs?: number) => void {
  let server: Server | undefined;
  let app: Desktop | undefined;
  let line: OverLine["line"] | undefined;
  beforeAll(async () => {
    const bad = process.env.OMP_TEST_LINE !== undefined;
    server = await Server.start({ ...options.server, line: bad });
    if (bad) line = await lineTo(server);
    app = await Desktop.open(server, options);
    line?.become(USUAL);
  }, 120_000);
  afterAll(async () => {
    await app?.quit();
    await line?.close();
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
          if (app.ended === undefined) expect(await app.misfits()).toEqual([]);
        } catch (failure) {
          await keep(app, name).catch(() => undefined);
          throw failure;
        }
      },
      withinMs * PATIENCE,
    );
}
