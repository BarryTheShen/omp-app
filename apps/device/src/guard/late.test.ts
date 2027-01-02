/** What comes while the guard is in the middle of something: an off, a lock, a removal, a password typed late. */
import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { guardRequest } from "../agent/guard-client";
import { added, allow, job, PHONE, PUBLIC_KEY, type Setting, setUp } from "./test-phones";

/** A step that goes on when the test says so. */
function gate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { wait: () => promise, open: () => resolve() };
}

const SUDO = { sudoMinutes: 30 };

test("nothing is given while an access with sudo is still ending: what it leaves to review comes first", async () => {
  const setting = await setUp();
  const { guard, hooks, asked } = setting;
  const key = await added(setting);
  const ways: readonly (() => Promise<string | null>)[] = [
    () => allow(setting, key),
    () => guard.on(process.pid, 30, PUBLIC_KEY),
    () => job(setting, { thread: "t-2" }),
  ];
  for (const give of ways) {
    expect(await job(setting, { thread: "t-9", ...SUDO })).toBeNull();
    const slow = gate();
    hooks.stopAll = slow.wait;
    const off = guard.off();
    const before = asked.length;
    const giving = give();
    await Bun.sleep(30);
    slow.open();
    await off;
    expect(await giving).toContain("reviewed first");
    expect(asked).toHaveLength(before);
    expect(guard.state()).toMatchObject({ on: false, reviewPending: true });
    expect(await guard.acknowledge(process.pid)).toBeNull();
  }
});

test("an off after the password, while the account is looked at, ends the access that begins; its review stays", async () => {
  const setting = await setUp();
  const { guard, hooks } = setting;
  expect(await job(setting, SUDO)).toBeNull();
  hooks.problem = async () => {
    delete hooks.problem;
    await guard.off();
  };
  expect(await guard.on(process.pid, 30, PUBLIC_KEY)).toContain("turned off meanwhile");
  expect(guard.state()).toMatchObject({ on: false, reviewPending: true });
});

test("a password typed late settles the review that its dialog named, and lengthens the access it was asked in", async () => {
  const setting = await setUp();
  const { guard, hooks, dir, asked } = setting;
  const late = async (
    action: string,
    ask: () => Promise<string | null>,
    meanwhile: () => unknown,
  ) => {
    const typed = gate();
    hooks.verify = async (each) => {
      if (each === action) await typed.wait();
    };
    const answer = ask();
    await Bun.sleep(10);
    await meanwhile();
    typed.open();
    return answer;
  };
  expect(await job(setting, SUDO)).toBeNull();
  await guard.off();
  const acknowledged = await late(
    "acknowledge",
    () => guard.acknowledge(process.pid),
    async () => {
      expect(await job(setting, { ...SUDO, reviewed: true })).toBeNull();
      await writeFile(join(dir, "watched"), "left by the second access");
      await guard.off();
    },
  );
  expect(acknowledged).toContain("other changes to review");
  expect(guard.state()).toMatchObject({ reviewPending: true });
  expect(asked.find(({ action }) => action === "acknowledge")?.message).not.toContain("watched");
  delete hooks.verify;
  expect(await guard.acknowledge(process.pid)).toBeNull();

  const key = await added(setting);
  expect(await guard.on(process.pid, 30, PUBLIC_KEY)).toBeNull();
  const extended = await late(
    "extend",
    () => guard.extend(process.pid, 480),
    async () => {
      await guard.off();
      expect(await allow(setting, key, { minutes: 5 })).toBeNull();
    },
  );
  expect(extended).toBe("agent access is off");
  expect(guard.state().until).toBe("2027-01-02T10:05:00.000Z");
});

test("a screen locked, or a phone removed, while its access is being given: nothing is on", async () => {
  const steps: readonly ((setting: Setting) => unknown)[] = [
    ({ person }) => {
      person.unlocked = false;
    },
    ({ guard }) => guard.phone({ ask: { op: "remove", phone: PHONE.id }, publicKey: PUBLIC_KEY }),
  ];
  for (const meanwhile of steps) {
    const setting = await setUp();
    const key = await added(setting);
    setting.hooks.reset = async () => {
      delete setting.hooks.reset;
      await meanwhile(setting);
    };
    expect(await allow(setting, key)).toMatch(/screen is locked|was removed/);
    expect(setting.guard.state()).toMatchObject({ on: false, jobs: [] });
  }
});

test("an off ends what is being given; with nothing on or on its way it has nothing to do", async () => {
  const setting = await setUp();
  const { guard, hooks } = setting;
  const key = await added(setting);
  const off = () => guardRequest(guard.controlSocket, { op: "off" });
  let resets = 0;
  hooks.reset = async () => {
    resets += 1;
    // The agent asks for it as the screen locks, before it heard that access is on.
    if (resets === 1) expect(await off()).toMatchObject({ ok: true });
  };
  expect(guard.live).toBe(false);
  const giving = allow(setting, key);
  await Bun.sleep(0);
  expect(guard.live).toBe(true);
  expect(await giving).toContain("turned off meanwhile");
  expect(guard.state().on).toBe(false);
  const before = resets;
  expect(await off()).toMatchObject({ ok: true });
  expect([guard.live, resets]).toEqual([false, before]);
});
