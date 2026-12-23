import { afterAll, beforeAll, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OPENED } from "./features";
import { close, type OverLine, overLine, THREAD } from "./line";
import { until } from "./server";

/**
 * Where this app has each word of each screen, on the same content and at the same size as the web app's
 * (`../web/places.spec.ts`): `compare.ts` holds the two against each other. It checks nothing itself.
 */
const OUT = join(process.env.OMP_TEST_OUT ?? ".", "places");
/** The replies the web's file has. */
const REPLIES = [
  "table_probe",
  "stream_code",
  "math_shapes",
  "file_links",
  "run_bash",
  "run_failing_bash",
  "make_todos",
  "ask_user",
];

let world: OverLine | undefined;
beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  world = await overLine("none");
}, 180_000);
afterAll(async () => {
  if (world !== undefined) await close(world);
}, 60_000);

test("the places of every word", async () => {
  if (world === undefined) throw new Error("the app did not open");
  const up = world;
  const { app } = up;
  const tell = async (name: string): Promise<void> => {
    app.move(800, 2);
    await Bun.sleep(900);
    const file = join(OUT, name.replaceAll(/[^\w]+/g, "-"));
    writeFileSync(`${file}.json`, JSON.stringify(await app.settle()));
    app.picture(`places/${name.replaceAll(/[^\w]+/g, "-")}`);
  };
  await tell("the chat");
  for (const feature of Object.values(OPENED).flat()) {
    try {
      await feature.before?.(up);
      await feature.act(up);
      await until(feature.name, () => feature.done(up), 20_000);
      await tell(feature.name);
      await feature.back(up);
    } catch (failure) {
      console.log(`MISSED ${feature.name}: ${String(failure).split("\n")[0]}`);
      app.key("Escape");
    }
  }
  const row = OPENED.chats?.find((feature) => feature.name === "Open a thread");
  if (row !== undefined) {
    await row.before?.(up);
    await row.act(up);
    await until(THREAD, () => row.done(up));
    await tell("a thread open");
    await row.back(up);
  }
  app.key("ctrl+o");
  await Bun.sleep(1_000);
  await tell("a new chat");
  for (const reply of REPLIES) {
    await app.newChat();
    await app.say(reply);
    await Bun.sleep(8_000);
    await tell(`Reply, ${reply}`);
  }
}, 900_000);
