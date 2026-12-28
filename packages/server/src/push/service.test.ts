import { afterEach, expect, test } from "bun:test";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PushDevices } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { PushService } from "./service";

let dir: string | undefined;
afterEach(async () => {
  if (dir !== undefined) await removeTree(dir);
  dir = undefined;
});

const subscription = (endpoint: string, device: string) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
    device,
  };
};

test("devices subscribe and leave; a push reaches each, and a device its push service says is gone is dropped", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-push-"));
  const file = join(dir, "push.json");
  const posted: { url: string; headers: Record<string, string> }[] = [];
  const service = new PushService({
    file,
    fetch: async (url, init) => {
      posted.push({ url, headers: init.headers as Record<string, string> });
      return new Response("", { status: url.includes("gone") ? 410 : 201 });
    },
  });
  const key = await service.publicKey();
  expect(Buffer.from(key, "base64url")).toHaveLength(65);
  // The file holds the private key and the devices: owner-only.
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);

  await service.subscribe(subscription("https://web.push.apple.com/phone", "iPhone"));
  // The same device again replaces itself.
  await service.subscribe(subscription("https://web.push.apple.com/phone", "iPhone"));
  const listed = await service.subscribe(
    subscription("https://updates.push.services.mozilla.com/gone", "Old laptop"),
  );
  expect(PushDevices.parse(listed).devices.map((each) => each.device)).toEqual([
    "iPhone",
    "Old laptop",
  ]);
  // Nothing that would let anyone push is listed.
  expect(JSON.stringify(listed)).not.toContain("push.apple.com");

  expect(
    await service.send({
      title: "A question waits",
      body: "Fix the build",
      chat: "t-1",
      tag: "question-t-1",
    }),
  ).toEqual({
    sent: 1,
    failed: 1,
    again: [],
  });
  expect(posted.map((each) => each.url).sort()).toEqual([
    "https://updates.push.services.mozilla.com/gone",
    "https://web.push.apple.com/phone",
  ]);
  expect(posted[0]?.headers.authorization).toContain(`k=${key}`);
  expect(posted[0]?.headers.topic).toHaveLength(32);
  expect((await service.devices()).devices.map((each) => each.device)).toEqual(["iPhone"]);

  // The keys stay across a restart: devices subscribed with this key keep working.
  expect(await new PushService({ file }).publicKey()).toBe(key);
  const id = (await service.devices()).devices[0]?.id ?? "";
  expect((await service.unsubscribe({ id })).devices).toEqual([]);
  expect(JSON.parse(await readFile(file, "utf8")).devices).toEqual([]);
});

test("a device whose push service had no answer, or trouble of its own, is named, and can be sent to alone", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-push-"));
  const answers: Record<string, () => Response> = {
    "https://a.example/fine": () => new Response("", { status: 201 }),
    "https://a.example/trouble": () => new Response("", { status: 503 }),
    "https://a.example/refused": () => new Response("", { status: 400 }),
    "https://a.example/away": () => {
      throw new Error("no network");
    },
  };
  const posted: string[] = [];
  const service = new PushService({
    file: join(dir, "push.json"),
    fetch: async (url) => {
      posted.push(url);
      return answers[url]?.() ?? new Response("", { status: 502 });
    },
  });
  for (const endpoint of Object.keys(answers))
    await service.subscribe(subscription(endpoint, endpoint));
  await service.setBark({ server: "https://bark.example", deviceKey: "abcdefgh" });
  const message = { title: "Fix the build", body: "Waiting for you" };
  const { sent, failed, again } = await service.send(message);
  expect({ sent, failed }).toEqual({ sent: 1, failed: 4 });
  expect(again.toSorted()).toEqual(["bark", "https://a.example/away", "https://a.example/trouble"]);
  posted.length = 0;
  await service.send(message, ["bark", "https://a.example/away"]);
  expect(posted.toSorted()).toEqual(["https://a.example/away", "https://bark.example/abcdefgh"]);
});

test("a removed device's notifications end; the others' go on, also those of a subscription from before devices were kept", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-push-"));
  const posted: string[] = [];
  const service = new PushService({
    file: join(dir, "push.json"),
    fetch: async (url) => {
      posted.push(url);
      return new Response("", { status: 201 });
    },
  });
  await service.subscribe(subscription("https://web.push.apple.com/lost", "iPhone"), "lost-phone");
  await service.subscribe(subscription("https://web.push.apple.com/kept", "iPad"), "tablet");
  await service.subscribe(subscription("https://web.push.apple.com/old", "Laptop"), null);
  await service.forget("lost-phone");
  await service.send({ title: "A question waits", body: "Fix the build" });
  expect(posted.sort()).toEqual([
    "https://web.push.apple.com/kept",
    "https://web.push.apple.com/old",
  ]);
});
