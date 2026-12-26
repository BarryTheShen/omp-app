import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deviceKeyHash, newDeviceKey } from "../devices/store";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { authorityNote, YOUR_YES_VARIABLE } from "./note";
import { Seal } from "./seal";
import { STANDARD, YourYesList } from "./your-yes";

let appDataDir: string;
beforeEach(async () => {
  appDataDir = await mkdtemp(join(tmpdir(), "your-yes-"));
});
afterEach(() => removeTree(appDataDir));

const key = newDeviceKey();
const phone = { id: "phone", keyHash: deviceKeyHash(key) };
const file = () => join(appDataDir, "seal", "your-yes.json");

/** A server that starts with the phone paired and signed in, or with no device yet. */
async function server(paired = true) {
  const seal = await Seal.open({ appDataDir, devices: () => (paired ? [phone] : []) });
  if (paired) seal.signedIn("phone", key);
  const list = await YourYesList.open({ appDataDir, seal });
  await seal.settled();
  return list;
}

test("the app's own list holds until the user saves theirs, which stands after a restart", async () => {
  const first = await server();
  expect(first.read()).toEqual({ lines: [...STANDARD], standard: [...STANDARD], lost: false });
  const heard: unknown[] = [];
  first.subscribe((now) => heard.push(now.lines));
  await first.save(["Money", "Mails to my professors"]);
  expect(heard).toEqual([["Money", "Mails to my professors"]]);
  expect((await server()).read()).toMatchObject({
    lines: ["Money", "Mails to my professors"],
    lost: false,
  });
  // Nothing at all may be on it.
  await first.save([]);
  expect((await server()).lines).toEqual([]);
});

test("a line a program takes out of the file is found out: the app's own list holds until the user saves again", async () => {
  await (await server()).save(["Money", "Mails to my professors"]);
  const kept = JSON.parse(await readFile(file(), "utf8"));
  await writeFile(file(), JSON.stringify({ ...kept, lines: ["Money"] }));
  const after = await server();
  expect(after.read()).toMatchObject({ lines: [...STANDARD], lost: true });
  await writeFile(file(), "not even a list");
  expect((await server()).read()).toMatchObject({ lines: [...STANDARD], lost: true });
  await after.save(["Money"]);
  expect((await server()).read()).toMatchObject({ lines: ["Money"], lost: false });
});

test("one saved before the first device was paired stands as found", async () => {
  await (await server(false)).save(["Money"]);
  expect((await server()).read()).toMatchObject({ lines: ["Money"], lost: false });
  expect((await server()).read()).toMatchObject({ lines: ["Money"], lost: false });
});

test("a chat is told the list as it starts; without a line, only whose word counts", () => {
  const told = authorityNote({ [YOUR_YES_VARIABLE]: JSON.stringify(["Money", "Mails"]) });
  expect(told).toEndWith("needs no second yes.\n- Money\n- Mails");
  for (const env of [{}, { [YOUR_YES_VARIABLE]: "[]" }, { [YOUR_YES_VARIABLE]: "{" }])
    expect(authorityNote(env)).toEndWith("they are signed in as the user.");
});
