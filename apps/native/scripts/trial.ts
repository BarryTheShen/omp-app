/** Debugging only, never to be landed: two swipes in quick succession, and many presses, sent straight to the driver. */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { APP, type Around, type Driver, inReach, type Thing } from "./robot";

const DETAILS = /^Details/;
const SHUT = /^Close the details$/;
const LIST = /^Search chats$/;

export async function trialUses(
  driver: Driver,
  around: Around,
  { minutes }: { readonly seed: number; readonly minutes: number },
): Promise<{ readonly report: string; readonly found: readonly string[] }> {
  const ends = Date.now() + minutes * 60_000;
  const note = (what: Record<string, unknown>) =>
    appendFileSync(
      join(around.out, "robot.jsonl"),
      `${JSON.stringify({ t: new Date().toISOString(), ...what })}\n`,
    );
  const found: string[] = [];
  const simctl = (...args: string[]) => spawnSync("xcrun", ["simctl", ...args]);
  const picture = (name: string) =>
    simctl("io", around.udid, "screenshot", "--type=jpeg", join(around.out, `robot-${name}.jpg`));
  const there = async (name: RegExp): Promise<Thing | undefined> =>
    inReach(await driver.shown()).find((thing) => name.test(thing.name));
  const until = async (name: RegExp, ms: number): Promise<Thing | undefined> => {
    for (const end = Date.now() + ms; ; ) {
      const thing = await there(name);
      if (thing !== undefined || Date.now() > end) return thing;
      await Bun.sleep(40);
    }
  };
  const tap = ({ x, y, width, height }: Thing) => driver.press(x + width / 2, y + height / 2);

  const relaunch = async (): Promise<void> => {
    simctl("terminate", around.udid, APP);
    simctl("launch", around.udid, APP);
    if (around.onTablet) await driver.turn("landscapeLeft");
    const row = around.onTablet ? await until(/^Long answers,/, 60_000) : undefined;
    if (row !== undefined) await tap(row);
    await until(DETAILS, 60_000);
    await Bun.sleep(500 + Math.random() * 6_000);
  };

  /** Two swipes from the left edge, the second begun `apart` ms after the first: from the panel to the chat list. */
  const twice = async (apart: number, width: number, y: number): Promise<void> => {
    const details = await until(DETAILS, 10_000);
    if (details === undefined) return relaunch();
    await tap(details);
    if ((await until(SHUT, 5_000)) === undefined) {
      found.push(`the panel did not open (${apart})`);
      return;
    }
    await Bun.sleep(900);
    const from = performance.now();
    const swipe = () => driver.swipe([3, y], [width * 0.75, y], 0.1);
    const first = swipe().then(() => performance.now() - from);
    await Bun.sleep(apart);
    const begun = performance.now() - from;
    const second = swipe().then(() => performance.now() - from);
    const took = [await first, begun, await second].map(Math.round);
    await Bun.sleep(1_200);
    const things = inReach(await driver.shown());
    const list = things.some(({ name }) => LIST.test(name));
    const panel = things.some(({ name }) => SHUT.test(name));
    note({ apart, took, list, panel });
    if (!list) {
      picture(`apart-${apart}-${Date.now() % 100_000}`);
      if (panel) await driver.swipe([3, y], [width * 0.75, y], 0.1);
    } else await driver.swipe([width * 0.85, y], [width * 0.05, y], 0.2);
    await Bun.sleep(1_000);
  };

  await relaunch();
  const app = (await driver.shown()).find((thing) => thing.kind === 2);
  const [width, height] = [app?.width ?? 393, app?.height ?? 852];
  if (!around.onTablet)
    for (let round = 0; round < 5; round += 1)
      for (const apart of [170, 230, 300, 380, 460, 550, 700, 900])
        await twice(apart, width, height * 0.6);
  note({ swipes: "done" });

  let presses = 0;
  let lost = 0;
  for (let round = 0; Date.now() < ends; round += 1) {
    if (round % 8 === 0) await relaunch();
    for (const [button, after] of [
      [DETAILS, SHUT],
      [SHUT, null],
    ] as const) {
      const thing = await until(button, 10_000);
      if (thing === undefined) {
        note({ missing: String(button) });
        await relaunch();
        break;
      }
      const at = new Date().toISOString();
      await tap(thing);
      presses += 1;
      const came = async (): Promise<boolean> => {
        if (after !== null) return (await until(after, 3_000)) !== undefined;
        for (const end = Date.now() + 3_000; Date.now() < end; await Bun.sleep(40))
          if ((await there(SHUT)) === undefined) return true;
        return false;
      };
      if (await came()) continue;
      lost += 1;
      note({ lost: String(button), at, presses });
      picture(`lost-${presses}`);
    }
  }
  note({ presses, lost });
  if (lost > 0) found.push(`${lost} of ${presses} presses did nothing`);
  return { report: `${presses} presses, ${lost} lost`, found };
}
