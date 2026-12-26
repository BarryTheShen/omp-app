import { expect } from "bun:test";
import { STILL_MS } from "./desktop";
import { FAILED, WAITING } from "./words";
import { world } from "./world";

const check = world({
  size: [1600, 900],
  server: { files: { "README.md": "# Read me\n", "src/main.ts": "export const answer = 42;\n" } },
});

for (const panel of [
  "Usage",
  "Subagents",
  "Progress",
  "Jobs",
  "Workbench",
  "Questions",
  "Files",
  "Ports",
  "Browser",
  "Agent access",
])
  check(`the ${panel} panel opens at once, shows what it has, and closes`, async ({ app }) => {
    if ((await app.all({ kind: "Rich" })).length === 0) {
      await app.newChat();
      await app.say("hello");
      await app.one({ text: "pong", in: await app.transcript() });
    }
    const before = await app.transcript();
    const ms = await app.pause(async () => {
      await app.press({
        name: new RegExp(`^${panel}(?:,|$)`),
        kind: /RailButton|ToolButton/,
        at: -1,
      });
    });
    const place = { x: 1100, y: 0, w: 455, h: 900 };
    await Bun.sleep(1_500);
    await app.settle();
    app.picture(`panel-${panel.replaceAll(" ", "-").toLowerCase()}`);
    const words = (await app.all({ in: place })).flatMap((item) => item.text ?? item.name ?? []);
    expect(words.length).toBeGreaterThan(2);
    expect(words.filter((one) => WAITING.test(one))).toEqual([]);
    expect(words.filter((one) => FAILED.test(one))).toEqual([]);
    expect(ms).toBeLessThan(STILL_MS);
    // The chat made room for it, and has all of it back.
    expect((await app.transcript()).w).toBeLessThan(before.w);
    await app.press({
      name: new RegExp(`^${panel}(?:,|$)`),
      kind: /RailButton|ToolButton/,
      at: -1,
    });
    await app.settle();
    expect((await app.transcript()).w).toBe(before.w);
  });

check("a panel's edge follows the pointer, and keeps the width it is left at", async ({ app }) => {
  await app.press({ name: /^Files(?:,|$)/, kind: "RailButton" });
  await app.settle();
  const edge = await app.one({ name: /Resize the (?:side )?panel/i });
  const from = edge.x + edge.w / 2;
  const { spawnSync } = await import("node:child_process");
  const mouse = (...args: string[]) => spawnSync("xdotool", args);
  mouse("mousemove", String(from), "400", "mousedown", "1");
  await app.stood();
  for (let x = from; x > from - 300; x -= 10) {
    mouse("mousemove", String(x), "400");
    await Bun.sleep(12);
  }
  mouse("mouseup", "1");
  await app.settle();
  expect(await app.stood()).toBeLessThan(STILL_MS);
  const moved = await app.one({ name: /Resize the (?:side )?panel/i });
  expect(Math.abs(moved.x + moved.w / 2 - (from - 290))).toBeLessThan(12);
});
