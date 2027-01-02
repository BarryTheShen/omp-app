import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deviceKeyHash, newDeviceKey } from "../devices/store";
import { type KnownDevice, Seal } from "./seal";

let appDataDir: string;
beforeEach(async () => {
  appDataDir = await mkdtemp(join(tmpdir(), "omp-app-seal-"));
});
afterEach(() => rm(appDataDir, { recursive: true, force: true }));

interface Device extends KnownDevice {
  readonly key: string;
}
const device = (id: string): Device => {
  const key = newDeviceKey();
  return { id, key, keyHash: deviceKeyHash(key) };
};
/** A server that starts with these devices paired; `paired` may change while it runs. */
async function server(paired: Device[]) {
  const seal = await Seal.open({
    appDataDir,
    devices: () => paired.map(({ id, keyHash }) => ({ id, keyHash })),
  });
  let isNew = false;
  seal.whenNew(() => {
    isNew = true;
  });
  return { seal, isNew, signsIn: ({ id, key }: Device) => seal.signedIn(id, key) };
}
const file = () => join(appDataDir, "seal", "seal.json");
const saved = async () => JSON.parse(await readFile(file(), "utf8"));

describe("the seal on the user's words", () => {
  test("any device paired as it was made opens it after a restart, and what was sealed before holds", async () => {
    const [phone, laptop] = [device("phone"), device("laptop")];
    const first = await server([phone, laptop]);
    expect(first.isNew).toBe(true);
    first.signsIn(phone);
    first.signsIn(laptop);
    const signature = first.seal.sign("yes, send it");
    await first.seal.settled();

    for (const back of [phone, laptop]) {
      const later = await server([phone, laptop]);
      expect(later.isNew).toBe(false);
      expect(later.seal.mark).toBe(first.seal.mark);
      // Checking needs no device; signing does.
      expect(later.seal.holds("yes, send it", signature)).toBe(true);
      expect(later.seal.holds("yes, send all", signature)).toBe(false);
      expect(() => later.seal.sign("x")).toThrow("Open the app on another device");
      const sealed: string[] = [];
      later.seal.whenOpen(() => sealed.push(later.seal.sign("x")));
      expect(sealed).toEqual([]);
      expect(later.seal.counts(back.id)).toBe(false);
      later.signsIn(back);
      expect(later.seal.counts(back.id)).toBe(true);
      expect(first.seal.holds("x", sealed[0] ?? "")).toBe(true);
    }
  });

  test("one that had not signed in when the server ended gets its lock when another has opened the seal", async () => {
    const [phone, laptop] = [device("phone"), device("laptop")];
    const first = await server([phone, laptop]);
    first.signsIn(phone);
    await first.seal.settled();
    const second = await server([phone, laptop]);
    second.signsIn(laptop);
    expect(second.seal.counts("laptop")).toBe(true);
    expect(() => second.seal.sign("x")).toThrow("Open the app on another device");
    second.signsIn(phone);
    await second.seal.settled();
    const third = await server([phone, laptop]);
    third.signsIn(laptop);
    expect(third.seal.sign("x")).toBeString();
  });

  test("a device paired later counts only once one that counts let it in", async () => {
    const [phone, tablet] = [device("phone"), device("tablet")];
    const paired = [phone];
    const { seal, signsIn } = await server(paired);
    paired.push(tablet);
    signsIn(tablet);
    expect([seal.counts("tablet"), seal.knows("tablet"), seal.counts(null)]).toEqual([
      false,
      false,
      false,
    ]);
    signsIn(phone);
    expect(await seal.letIn("tablet")).toBe(true);
    expect([seal.counts("tablet"), seal.knows("tablet")]).toEqual([true, true]);
    await seal.settled();
    const later = await server(paired);
    later.signsIn(tablet);
    expect(later.seal.sign("x")).toBeString();
  });

  test("a removed device opens it no more, and when none is left the next one starts a new seal", async () => {
    const [phone, tablet] = [device("phone"), device("tablet")];
    const paired = [phone];
    const { seal, signsIn } = await server(paired);
    signsIn(phone);
    const { mark } = seal;
    paired.pop();
    seal.removed("phone");
    expect([seal.counts("phone"), seal.counts(null)]).toEqual([false, true]);
    await seal.settled();
    expect((await saved()).locks).toEqual({});
    paired.push(tablet);
    signsIn(tablet);
    expect(await seal.letIn("tablet")).toBe(true);
    expect(seal.counts("tablet")).toBe(true);
    expect(seal.mark).not.toBe(mark);
  });

  test("a device counts when one that counts let it in, not by a command on the server's computer", async () => {
    const [phone, laptop, stranger, borrowed] = ["phone", "laptop", "stranger", "borrowed"].map(
      device,
    ) as [Device, Device, Device, Device];
    const paired = [phone];
    const { seal, signsIn } = await server(paired);
    signsIn(phone);
    paired.push(laptop);
    await seal.paired(laptop.id, laptop.key, phone.id);
    paired.push(stranger);
    await seal.paired(stranger.id, stranger.key, null);
    expect(paired.map(({ id }) => seal.counts(id))).toEqual([true, true, false]);
    // One that does not count lets in none that does; a computer that lends its browser is no device of the user's.
    paired.push(device("next"));
    await seal.paired("next", (paired.at(-1) as Device).key, stranger.id);
    await seal.paired(borrowed.id, borrowed.key, phone.id);
    expect([seal.counts("next"), seal.counts("borrowed")]).toEqual([false, false]);
    // Said on one that counts to be the user's, after all.
    expect(await seal.letIn("stranger")).toBe(true);
    expect(seal.counts("stranger")).toBe(true);
  });

  test("without a paired device the server's own page is the user, and nothing is written", async () => {
    const { seal, isNew } = await server([]);
    expect([isNew, seal.mark, seal.counts(null)]).toEqual([false, null, true]);
    expect(await Bun.file(file()).exists()).toBe(false);
  });
});

/**
 * As a server of December 2026 wrote it for one phone (made up, as is its key). What it was locked under is named only in
 * `seal.ts`: with another name there, no device would open the seal it has.
 */
const EARLIER = {
  key: "a-key-of-a-made-up-device-for-this-test-only",
  signature:
    "fL_BC-DVTUeZ_P_KfcHb5XRE59QixQ1fV0v8VEs3N4Ck9BrWT0tcJIKoMoLsUPSGwSg45X6PvW3mGz6bsO24Dg",
  file: {
    version: 1,
    checks: "H_fziT9qyf3RX1sba8b7D0BjgE2sG6IBrIb3jZIpPB0",
    first: {
      devices: [
        {
          id: "phone",
          keyHash: "3c0d7afb9fedf767fcd1ab58117715dea94b06b876b8451532df502e4a7442b7",
        },
      ],
      signature:
        "cCF5pWgf2o6PLGMkhhkxj4_IW01bWyF4aXiisFf2KRjVzQbbcqc0mv3hwnPyldU70ZRqJm60T7ovn5bWDgA9AQ",
    },
    locks: {
      phone:
        "1ImhUfPs9QRBS1rpwmtMQOFj1LgK6QvgtxcgirqmdzmKGMnHt91rox6imRS0cYZuMtGboSwunmOMDJimqba3H5jLgpjLQOk",
    },
  },
};

test("a seal of an earlier version opens for its device", async () => {
  await mkdir(join(appDataDir, "seal"));
  await writeFile(file(), JSON.stringify(EARLIER.file));
  const { key, signature } = EARLIER;
  const { seal, isNew, signsIn } = await server([
    { id: "phone", key, keyHash: deviceKeyHash(key) },
  ]);
  expect(isNew).toBe(false);
  expect(seal.holds("yes, send it", signature)).toBe(true);
  signsIn({ id: "phone", key, keyHash: deviceKeyHash(key) });
  expect(seal.counts("phone")).toBe(true);
  expect(seal.sign("yes, send it")).toBe(signature);
});

describe("a program that writes into the seal's file", () => {
  const spy = device("spy");

  test("a device added to the first ones makes the seal another, which the apps see", async () => {
    const phone = device("phone");
    const { seal, signsIn } = await server([phone]);
    signsIn(phone);
    await seal.settled();
    const now = await saved();
    now.first.devices.push({ id: spy.id, keyHash: spy.keyHash });
    await writeFile(file(), JSON.stringify(now));
    const later = await server([phone]);
    expect(later.isNew).toBe(true);
    expect(later.seal.mark).not.toBe(seal.mark);
    later.signsIn(spy);
    expect(later.seal.counts("spy")).toBe(false);
  });

  test("a lock from another seal does not count, nor does a whole seal of its own open for the user's device", async () => {
    const phone = device("phone");
    const { seal, signsIn } = await server([phone]);
    signsIn(phone);
    await seal.settled();
    const his = await saved();
    await rm(file());
    const own = await server([spy]);
    own.signsIn(spy);
    await own.seal.settled();
    const forged = await saved();

    await writeFile(file(), JSON.stringify({ ...his, locks: { ...his.locks, ...forged.locks } }));
    const mixed = await server([phone, spy]);
    mixed.signsIn(spy);
    expect(mixed.seal.counts("spy")).toBe(false);
    mixed.signsIn(phone);
    mixed.signsIn(spy);
    expect([mixed.seal.counts("phone"), mixed.seal.counts("spy")]).toEqual([true, false]);

    await writeFile(file(), JSON.stringify(forged));
    const swapped = await server([phone, spy]);
    swapped.signsIn(phone);
    expect(swapped.seal.counts("phone")).toBe(false);
    expect(swapped.seal.mark).not.toBe(seal.mark);
  });
});
