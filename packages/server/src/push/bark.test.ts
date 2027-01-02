import { afterEach, expect, test } from "bun:test";
import { createDecipheriv } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BarkSettings } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { barkIv, barkRequest } from "./bark";
import { PushService } from "./service";

let dir: string | undefined;
afterEach(async () => {
  if (dir !== undefined) await removeTree(dir);
  dir = undefined;
});

const decrypt = (ciphertext: string, key: string, iv: string): unknown => {
  const decipher = createDecipheriv(
    `aes-${key.length * 8}-cbc`,
    Buffer.from(key, "utf8"),
    Buffer.from(iv, "utf8"),
  );
  return JSON.parse(
    Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString(
      "utf8",
    ),
  );
};

test("a push to Bark: a form POST to the server's device key, opening the chat in the RN app, replacing by tag", () => {
  const request = barkRequest(
    { server: "https://bark.example.com/", deviceKey: "AbCdEfGh12", encryptionKey: null },
    { title: "Fix the build", body: "Waiting for you", chat: "t-1", tag: "chat-t-1" },
  );
  expect(request.url).toBe("https://bark.example.com/AbCdEfGh12");
  const form = new URLSearchParams(request.body);
  expect(Object.fromEntries(form)).toEqual({
    title: "Fix the build",
    body: "Waiting for you",
    group: brand.short,
    url: "ompapp-native://chat/t-1",
    level: "active",
    id: "omp-chat-t-1",
  });
});

test("with an encryption key the words travel as one AES-CBC ciphertext the Bark app decrypts", () => {
  for (const key of ["0123456789abcdef", "0123456789abcdef0123456789abcdef"]) {
    const iv = barkIv();
    expect(iv).toMatch(/^[A-Za-z0-9]{16}$/);
    const request = barkRequest(
      { server: "https://bark.example.com", deviceKey: "AbCdEfGh12", encryptionKey: key },
      { title: "Fix the build", body: "Completed", chat: "t-1", tag: "chat-t-1" },
      iv,
    );
    const form = new URLSearchParams(request.body);
    // Only what the Bark server needs travels in clear.
    expect([...form.keys()].sort()).toEqual(["ciphertext", "id", "iv", "level"]);
    // (With its spaces: three letters by themselves stand in random base64 now and then.)
    expect([...form.values()].join(" ")).not.toContain("Fix the build");
    expect(form.get("iv")).toBe(iv);
    expect(decrypt(form.get("ciphertext") ?? "", key, iv)).toEqual({
      title: "Fix the build",
      body: "Completed",
      group: brand.short,
      url: "ompapp-native://chat/t-1",
    });
  }
});

test("the Bark a device set goes with that device, and with no other", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-bark-"));
  const service = new PushService({ file: join(dir, "push.json") });
  const settings = { server: "https://bark.example.com", deviceKey: "AbCdEfGh12" };
  await service.setBark(settings, "phone");
  await service.forget("laptop");
  expect(await service.bark()).not.toBeNull();
  await service.forget("phone");
  expect(await service.bark()).toBeNull();
  // Set on the server's own computer: no device's to take away.
  await service.setBark(settings, null);
  await service.forget("phone");
  expect(await service.bark()).not.toBeNull();
});

test("the server keeps Bark's keys to itself, sends every notification there too, and stops once removed", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-bark-"));
  const file = join(dir, "push.json");
  const posted: string[] = [];
  let answer = { code: 200 };
  const service = new PushService({
    file,
    now: () => new Date("2026-12-02T01:00:00Z"),
    fetch: async (url) => {
      posted.push(url);
      return Response.json(answer);
    },
  });
  expect(await service.bark()).toBeNull();
  const set = await service.setBark({
    server: "https://bark.example.com",
    deviceKey: "AbCdEfGh12",
    encryptionKey: "0123456789abcdef",
  });
  expect(BarkSettings.parse(set)).toEqual({
    server: "https://bark.example.com",
    encrypted: true,
    since: "2026-12-02T01:00:00.000Z",
  });
  // What the port answers never holds a key; the owner-only file does.
  expect(JSON.stringify(await service.bark())).not.toContain("AbCdEfGh12");
  expect(await readFile(file, "utf8")).toContain("AbCdEfGh12");

  expect(
    await service.send({ title: "Fix the build", body: "Waiting for you", chat: "t-1" }),
  ).toEqual({ sent: 1, failed: 0, again: [] });
  expect(posted).toEqual(["https://bark.example.com/AbCdEfGh12"]);
  // A push meant for one browser device does not go to Bark.
  expect(
    await service.send({ title: "Test", body: "Test" }, ["https://web.push.apple.com/x"]),
  ).toEqual({
    sent: 0,
    failed: 0,
    again: [],
  });
  // Bark saying no (a device key it does not know) counts as not delivered.
  answer = { code: 400 };
  expect(await service.send({ title: "Fix the build", body: "Completed" })).toEqual({
    sent: 0,
    failed: 1,
    again: [],
  });

  expect(await service.removeBark()).toBeNull();
  expect(await readFile(file, "utf8")).not.toContain("AbCdEfGh12");
  expect(await service.send({ title: "Fix the build", body: "Completed" })).toEqual({
    sent: 0,
    failed: 0,
    again: [],
  });
  expect(posted).toHaveLength(2);
});
