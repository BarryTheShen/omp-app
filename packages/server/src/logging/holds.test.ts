import { expect, test } from "bun:test";
import { join } from "node:path";
import { heldIn } from "./holds";

const trace = (...names: string[]) => ({
  timestamp: 1,
  frames: names.map((name) => ({
    sourceID: 1,
    name,
    location: "",
    sourceURL: "",
    line: 1,
    column: 1,
    category: "DFG",
    flags: 0,
  })),
});

test("a hold is told by the functions it was in, the longest first, and by what began it", () => {
  const deep = trace("parse", "readLine", "", "readWindow", "window", "handle", "onMessage");
  const short = trace("sort", "chatList");
  expect(heldIn([deep, short, deep, deep])).toBe(
    "parse < readLine < ? < readWindow … onMessage 75%; sort < chatList 25%",
  );
  expect(heldIn([])).toBe("");
});

// In a process of its own: the sampler is one for the whole process.
test("a server that is held writes what held it, until the watch is off", async () => {
  const script = `
    import { createHoldWatch } from ${JSON.stringify(join(import.meta.dir, "holds"))};
    const watch = createHoldWatch({ info: (event, fields) => console.log(event, JSON.stringify(fields ?? {})) });
    function sortsForLong(ms) { const until = performance.now() + ms; while (performance.now() < until) [3, 1, 2].sort(); }
    watch.toggle();
    await Bun.sleep(120);
    setTimeout(function nightly() { sortsForLong(400); });
    await Bun.sleep(700);
    watch.toggle();
    setTimeout(() => sortsForLong(400));
    await Bun.sleep(700);
  `;
  const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "inherit" });
  const lines = (await new Response(child.stdout).text()).trim().split("\n");
  expect(await child.exited).toBe(0);
  expect(lines.map((line) => line.split(" ")[0])).toEqual(["holds.on", "held", "holds.off"]);
  const held = JSON.parse(lines[1]?.slice("held ".length) ?? "{}");
  expect(held.ms).toBeGreaterThan(250);
  expect(held.in).toContain("sortsForLong < nightly");
});
