/**
 * The usage numbers kept on the phone (`usageCache`): what the Usage tab's "This chat" shows at once, also after a
 * relaunch, while omp's answer comes over a slow link.
 */
import { beforeEach, expect, test } from "bun:test";
import { files } from "./fakeFiles";

const { forgetLoadedUsage, keepUsage, keptUsage } = await import("../src/usageCache");

beforeEach(() => {
  files.clear();
  forgetLoadedUsage();
});

test("a chat's numbers kept before a relaunch show after it", () => {
  keepUsage("chat-a", { stats: { cost: 1.5 }, tokensPerSecond: 40 });
  forgetLoadedUsage();
  expect(keptUsage<object>("chat-a")).toEqual({ stats: { cost: 1.5 }, tokensPerSecond: 40 });
  expect(keptUsage("chat-b")).toBeNull();
});

test("past 24 chats, the ones read longest ago are forgotten; reading one again keeps it", () => {
  for (let n = 0; n < 24; n += 1) keepUsage(`chat-${n}`, n);
  keepUsage("chat-0", "again");
  keepUsage("chat-24", 24);
  forgetLoadedUsage();
  expect(keptUsage<string>("chat-0")).toBe("again");
  expect(keptUsage("chat-1")).toBeNull();
  expect(keptUsage<number>("chat-24")).toBe(24);
});
