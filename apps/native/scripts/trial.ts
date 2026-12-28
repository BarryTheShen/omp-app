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
  { minutes, seed }: { readonly seed: number; readonly minutes: number },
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

  const app = (await driver.shown()).find((thing) => thing.kind === 2);
  const [width, height] = [app?.width ?? 393, app?.height ?? 852];
  await relaunch();

  const shows = async (name: RegExp): Promise<boolean> => (await there(name)) !== undefined;
  /** From the left edge to the right (`way` 1) or from the right edge to the left, `angle` degrees off the level. */
  const slanted = (way: 1 | -1, angle: number, seconds: number, at: number) => {
    const from: [number, number] = [way === 1 ? 3 : width - 3, height * at];
    const turn = (angle * Math.PI) / 180;
    return driver.swipe(from, [from[0] + way * 280 * Math.cos(turn), from[1] - 280 * Math.sin(turn)], seconds);
  };
  const tally = new Map<string, [number, number]>();
  const count = (what: string, did: boolean) => {
    const [yes, all] = tally.get(what) ?? [0, 0];
    tally.set(what, [yes + (did ? 1 : 0), all + 1]);
  };
  const ready = async (): Promise<void> => {
    if (await shows(SHUT)) return;
    const details = await until(DETAILS, 5_000);
    if (details === undefined) return relaunch().then(ready);
    await tap(details);
    await until(SHUT, 5_000);
    await Bun.sleep(700);
  };

  if (seed >= 2) {
    const slants = [0, 20, 28, 36, -20, -28, -36];
    const speeds = [0.08, 0.15, 0.3, 0.8];
    /** `long` points from `x` at `y`, `angle` degrees off the level. */
    const from = (x: number, y: number, long: number, angle: number, seconds: number) => {
      const turn = (angle * Math.PI) / 180;
      return driver.swipe([x, y], [x + long * Math.cos(turn), y - Math.abs(long) * Math.sin(turn)], seconds);
    };
    const inChat = async (): Promise<void> => {
      if (await shows(SHUT)) {
        const x = await until(SHUT, 1_000);
        if (x !== undefined) await tap(x);
        await Bun.sleep(700);
      }
      if (await shows(LIST)) {
        await driver.press(width * 0.95, height * 0.5);
        await Bun.sleep(900);
      }
      if ((await until(DETAILS, 5_000)) === undefined) await relaunch();
    };
    const inList = async (): Promise<void> => {
      if (await shows(LIST)) return;
      await inChat();
      await driver.swipe([3, height * 0.5], [width * 0.8, height * 0.5], 0.2);
      await until(LIST, 3_000);
      await Bun.sleep(700);
    };

    // The chat: a swipe right opens the list, from the edge, near it and from the middle.
    for (const at of seed === 2 ? [] : [0.01, 0.5])
      for (const angle of slants)
        for (const seconds of speeds) {
          await inChat();
          await from(width * at, height * (angle < 0 ? 0.35 : 0.65), Math.min(280, width * (0.98 - at)), angle, seconds);
          await Bun.sleep(900);
          const open = await shows(LIST);
          note({ chat: at, angle, seconds, open });
          count(`list opens from ${at}, ${Math.abs(angle)} degrees`, open);
        }

    // The open list: a swipe left shuts it.
    for (const angle of slants)
      for (const seconds of speeds) {
        await inList();
        await from(width * 0.8, height * (angle < 0 ? 0.35 : 0.65), -280, angle, seconds);
        await Bun.sleep(900);
        const shut = !(await shows(LIST));
        note({ list: "shut", angle, seconds, shut });
        count(`list shuts, ${Math.abs(angle)} degrees`, shut);
      }

    // Two swipes right from the edge over the open list, which nothing takes: told as `dead-click` in the moments.
    await inList();
    await from(3, height * 0.65, 280, 0, 0.15);
    await from(3, height * 0.65, 280, 0, 0.15);
    note({ lost: "twice" });
    await Bun.sleep(2_000);

    // A chat's row in the list: a swipe right shows what is behind it (the row's own place moves), one back shuts it.
    for (const angle of slants)
      for (const seconds of speeds) {
        await inList();
        const row = await until(/^Long answers,/, 3_000);
        if (row === undefined) break;
        const y = row.y + row.height / 2;
        if (row.x > 60) await tap(row);
        await Bun.sleep(500);
        await from(width * 0.2, y, 180, angle, seconds);
        await Bun.sleep(700);
        const x = Math.round((await there(/^Long answers,/))?.x ?? -1);
        note({ row: "chat", angle, seconds, moved: x });
        count(`chat's row opens, ${Math.abs(angle)} degrees`, x > 60);
        if (x > 60) {
          await from(width * 0.7, y, -150, angle, seconds);
          await Bun.sleep(700);
          const [now, list] = [Math.round((await there(/^Long answers,/))?.x ?? -1), await shows(LIST)];
          note({ row: "chat, back", angle, seconds, moved: now, list });
          count(`chat's row shuts, ${Math.abs(angle)} degrees`, now >= 0 && now < 60 && list);
        }
      }

    // A thread's row in the panel's Workbench: a swipe left.
    await inChat();
    const details = await until(DETAILS, 3_000);
    if (details !== undefined) await tap(details);
    await until(SHUT, 5_000);
    const tab = await until(/^Workbench/, 3_000);
    if (tab !== undefined) await tap(tab);
    await Bun.sleep(1_500);
    const names = (await driver.shown()).map((thing) => thing.name);
    const title = names.find((name) => /^Close (?!the details)/.test(name))?.slice(6);
    note({ title, names: names.filter((name) => name !== "").slice(0, 60) });
    picture("workbench");
    if (title !== undefined) {
      const row = async () =>
        (await driver.shown()).find(
          (thing) => thing.name.includes(title) && !/^(Close|Pin|Unpin|Reopen) /.test(thing.name),
        );
      for (const angle of slants)
        for (const seconds of speeds) {
          const was = await row();
          if (was === undefined) break;
          const y = was.y + was.height / 2;
          await from(width * 0.8, y, -180, angle, seconds);
          await Bun.sleep(700);
          const moved = Math.round(was.x - ((await row())?.x ?? was.x));
          note({ row: "thread", angle, seconds, moved });
          count(`thread's row opens, ${Math.abs(angle)} degrees`, moved > 40);
          if (moved > 40) await from(width * 0.3, y, 150, 0, 0.25);
          await Bun.sleep(600);
        }
      for (const angle of slants)
        for (const seconds of speeds) {
          await ready();
          const was = await row();
          if (was === undefined) break;
          await from(width * 0.15, was.y + was.height / 2, 280, angle, seconds);
          await Bun.sleep(900);
          const shut = !(await shows(SHUT));
          note({ row: "thread, right", angle, seconds, shut });
          count(`panel shuts from a thread's row, ${Math.abs(angle)} degrees`, shut);
        }
    }
    const said = [...tally].map(([what, [yes, all]]) => `${what}: ${yes} of ${all}`);
    note({ said });
    if (seed === 2) return { report: said.join("; "), found };
    await inChat();
  }

  // Two straight swipes in quick succession: the panel, then the list.
  for (let round = 0; round < 4; round += 1)
    for (const apart of [170, 300, 460, 700]) await twice(apart, width, height * 0.6);
  note({ straight: "done" });

  // One swipe with a slant, over two of the panel's tabs: does it shut the panel?
  for (const tab of [/^Progress/, /^Workbench/]) {
    await ready();
    const button = await until(tab, 3_000);
    if (button !== undefined) await tap(button);
    await Bun.sleep(900);
    picture(`tab-${String(tab).replace(/\W/g, "")}`);
    for (const angle of [0, 20, 28, 36, 40, -20, -28, -36, -40, 60, -60])
      for (const seconds of [0.08, 0.15, 0.3, 0.8]) {
        await ready();
        await slanted(1, angle, seconds, angle < 0 ? 0.35 : 0.65);
        await Bun.sleep(900);
        const shut = !(await shows(SHUT));
        note({ tab: String(tab), angle, seconds, shut });
        count(`shut, ${Math.abs(angle)} degrees`, shut);
        if (shut && (await shows(LIST))) await driver.swipe([width * 0.85, 500], [width * 0.05, 500], 0.2);
      }
  }

  // From the right edge: does it pull the panel in?
  for (const angle of [0, 20, 28, 36, -20, -36])
    for (const seconds of [0.08, 0.15, 0.3, 0.8]) {
      if (await shows(SHUT)) {
        const x = await until(SHUT, 1_000);
        if (x !== undefined) await tap(x);
        await Bun.sleep(700);
      }
      await slanted(-1, angle, seconds, angle < 0 ? 0.35 : 0.65);
      await Bun.sleep(900);
      const open = await shows(SHUT);
      note({ opens: true, angle, seconds, open });
      count(`open, ${Math.abs(angle)} degrees`, open);
    }
  // Two just too steep for a swipe, at once: the app says that nothing took them (`dead-click` in the moments).
  await ready();
  await slanted(1, 43.5, 0.15, 0.65);
  await slanted(1, 43.5, 0.15, 0.65);
  await Bun.sleep(1_500);
  note({ steep: "twice", panel: await shows(SHUT) });
  await Bun.sleep(8_000);
  const said = [...tally].map(([what, [yes, all]]) => `${what}: ${yes} of ${all}`);
  note({ said, ended: Date.now() < ends });
  return { report: said.join("; "), found };
}
