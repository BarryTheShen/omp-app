import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SignInEnd } from "@omp-app/contracts";
import { removeTree } from "../fs/remove-tree";
import { endsOf, lastSignIn, readSignInEnds, SignInReminders } from "./sign-in-ends";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = Date.UTC(2027, 0, 1);

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await removeTree(folder);
});
const folder = async (): Promise<string> => {
  const made = await mkdtemp(join(tmpdir(), "omp-sign-in-ends-"));
  folders.push(made);
  return made;
};

const oauth = (provider: string, data: object) => ({
  provider,
  credential_type: "oauth",
  data: JSON.stringify(data),
});

test("a provider's sign-in ends when it said, or a month on for a Claude one that kept no end", () => {
  expect(
    endsOf([
      oauth("anthropic", { refreshExpires: now + 5 * DAY, authorizedAt: now, expires: now + HOUR }),
      // Neither says when it ends: a ChatGPT sign-in is made anew for as long as it is used.
      oauth("openai-codex", { authorizedAt: now, expires: now + HOUR }),
      { provider: "exa", credential_type: "api_key", data: '{"key":"k"}' },
    ]),
  ).toEqual([{ provider: "anthropic", name: "Claude", endsAt: now + 5 * DAY }]);
  expect(endsOf([oauth("anthropic", { authorizedAt: now, expires: now + HOUR })])).toEqual([
    { provider: "anthropic", name: "Claude", endsAt: now + 30 * DAY },
  ]);
  // The access it gave last works on past the end.
  expect(
    endsOf([oauth("anthropic", { refreshExpires: now + HOUR, expires: now + 6 * HOUR })])[0]
      ?.endsAt,
  ).toBe(now + 6 * HOUR);
});

test("a provider with another account or a key that goes on has the later end, or none", () => {
  const soon = oauth("anthropic", { refreshExpires: now + DAY });
  expect(
    endsOf([soon, oauth("anthropic", { refreshExpires: now + 20 * DAY })]).map(
      (each) => each.endsAt,
    ),
  ).toEqual([now + 20 * DAY]);
  expect(endsOf([soon, { provider: "anthropic", credential_type: "api_key", data: "{}" }])).toEqual(
    [],
  );
  expect(endsOf([{ ...soon, data: "not json" }])).toEqual([]);
});

test("omp's file says when its sign-ins end and when the last was made, without those that were ended", async () => {
  const file = join(await folder(), "agent.db");
  expect(readSignInEnds(file)).toEqual([]);
  expect(lastSignIn(file, "anthropic")).toBeNull();
  const db = new Database(file);
  db.run("CREATE TABLE other (id INTEGER)");
  expect(readSignInEnds(file)).toEqual([]);
  db.run(
    "CREATE TABLE auth_credentials (id INTEGER PRIMARY KEY, provider TEXT, credential_type TEXT, data TEXT, disabled_cause TEXT, updated_at INTEGER)",
  );
  const add = db.query(
    "INSERT INTO auth_credentials (provider, credential_type, data, disabled_cause, updated_at) VALUES (?, ?, ?, ?, ?)",
  );
  const claude = (data: object, ended: string | null) =>
    add.run("anthropic", "oauth", JSON.stringify(data), ended, now / 1000);
  claude({ refreshExpires: now + 20 * DAY, authorizedAt: now - HOUR }, "deleted by user");
  expect(lastSignIn(file, "anthropic")).toBeNull();
  // Its row was written again just now, with new access: the sign-in itself is two hours old.
  claude({ refreshExpires: now + 2 * DAY, authorizedAt: now - 2 * HOUR }, null);
  add.run("exa", "api_key", '{"key":"k"}', null, now / 1000);
  expect(readSignInEnds(file)).toEqual([
    { provider: "anthropic", name: "Claude", endsAt: now + 2 * DAY },
  ]);
  expect(lastSignIn(file, "anthropic")).toBe(now - 2 * HOUR);
  expect(lastSignIn(file, "exa")).toBe(now);
  expect(lastSignIn(file)).toBe(now);
  db.close();
});

test("each warning is pushed once, over a restart too, and again when it could not be sent", async () => {
  const file = join(await folder(), "sign-ins.json");
  let at = now;
  let ends: SignInEnd[] = [{ provider: "anthropic", name: "Claude", endsAt: now + 10 * DAY }];
  const told: string[] = [];
  let line = true;
  const open = () =>
    SignInReminders.open({
      file,
      now: () => at,
      read: () => ends,
      send: async ({ title }) => {
        if (!line) throw new Error("no line");
        told.push(title);
      },
    });
  const reminders = await open();
  await reminders.look();
  expect(told).toEqual([]);
  at = now + 7 * DAY;
  line = false;
  await expect(reminders.look()).rejects.toThrow("no line");
  line = true;
  await reminders.look();
  await reminders.look();
  expect(told.splice(0)).toEqual(["Claude's sign-in expires in 3 days"]);
  const after = await open();
  await after.look();
  at = now + 9 * DAY + 4 * HOUR;
  await after.look();
  await after.look();
  expect(told.splice(0)).toEqual(["Claude's sign-in expires in 20 hours"]);
  // Signed in again: the new one's own warnings come in their time.
  ends = [{ provider: "anthropic", name: "Claude", endsAt: at + 27 * DAY }];
  await after.look();
  at += 25 * DAY;
  await after.look();
  expect(told).toEqual(["Claude's sign-in expires in 2 days"]);
});
