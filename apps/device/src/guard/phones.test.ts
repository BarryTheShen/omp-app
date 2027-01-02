/** A phone that allows a chat's job in place of the password (`phones.ts`): what it can do, and what nobody can. */
import { expect, test } from "bun:test";
import { chmod, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PhoneAllowance } from "@omp-app/contracts";
import { guardRequest } from "../agent/guard-client";
import {
  addAsk,
  added,
  allow,
  allowance,
  job,
  MINUTE,
  number,
  PHONE,
  PUBLIC_KEY,
  phoneKey,
  setUp,
  shownCode,
} from "./test-phones";

test("a phone is added once with the password, and then allows a chat's job without it: access, time and folders", async () => {
  const setting = await setUp();
  const { guard, asked, logged, home } = setting;
  const key = await added(setting);
  expect(asked.map(({ action }) => action)).toEqual(["phone"]);
  expect(asked[0]?.message).toContain("server.example");
  expect(asked[0]?.message).toContain("never allow sudo");
  expect(guard.state().phones).toEqual([{ ...PHONE, addedAt: "2027-01-02T10:00:00.000Z" }]);

  expect(
    await allow(setting, key, {
      folders: [
        { path: "~/projects/app", write: true },
        { path: join(home, "notes"), write: false },
      ],
    }),
  ).toBeNull();
  const { on, until, jobs, sudoUntil } = guard.state();
  expect({ on, until, sudoUntil }).toEqual({
    on: true,
    until: "2027-01-02T11:00:00.000Z",
    sudoUntil: null,
  });
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    thread: "t-1",
    chat: "Fix the build",
    server: "server.example",
    phone: PHONE.name,
    folders: [
      { path: join(home, "projects/app"), write: true },
      { path: join(home, "notes"), write: false },
    ],
  });
  // The password was asked for the phone only.
  expect(asked).toHaveLength(1);
  expect(
    logged.some((line) => line.includes('"type":"job"') && line.includes("Ada's iPhone")),
  ).toBe(true);
});

test("the code's secret is told nowhere; the phone is still there after the guard's next start", async () => {
  const setting = await setUp();
  const secret = await shownCode(setting);
  const { key, privateKey } = phoneKey();
  await setting.guard.phone(await addAsk(secret, key));
  const file = join(setting.dir, "state", "phones.json");
  const told = [JSON.stringify(setting.guard.state()), ...setting.logged].join("\n");
  expect(told).not.toContain(secret);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  // What is kept is the public half: with it nobody allows anything, also who reads it as root.
  expect(await readFile(file, "utf8")).toContain(key);
  expect(await readFile(file, "utf8")).not.toContain(secret);
  await setting.guard.stop();
  const next = await setting.start(async () => true);
  expect(next.state().phones.map(({ id }) => id)).toEqual([PHONE.id]);
  expect(await allow({ guard: next }, privateKey)).toBeNull();
});

test("no password, no code; a code works once, for five minutes, and only for who has scanned it", async () => {
  const setting = await setUp();
  const { guard, person, logged } = setting;
  const { key } = phoneKey();
  const add = async (secret: string, phone = PHONE, its = key) =>
    (await guard.phone(await addAsk(secret, its, phone))).problem;
  const another = { id: "q".repeat(22), name: "Another" };
  person.password = false;
  expect(await guard.showCode(process.pid)).toEqual({ problem: "the password was not given" });
  expect(await add("k".repeat(43))).toContain("expired");
  person.password = true;
  const first = await shownCode(setting);
  expect(await add("k".repeat(43))).toContain("not the code");
  // A new code ends the one before it.
  const second = await shownCode(setting);
  expect(await add(first)).toContain("not the code");
  // A key that another put in its place on the way.
  const sent = await addAsk(second, key);
  if (sent.ask.op !== "add") throw new Error("not an add");
  const changed = { ...sent, ask: { ...sent.ask, key: phoneKey().key } };
  expect((await guard.phone(changed)).problem).toContain("not the code");
  expect(await add(second)).toBeNull();
  // The same message again, as after a lost answer: nothing changes, and nothing is noted.
  expect(await add(second)).toBeNull();
  expect(logged.filter((line) => line.includes("phone-added"))).toHaveLength(1);
  // Who has a picture of the code has nothing once it was used: neither a phone nor this phone's key.
  expect(await add(second, another)).toContain("expired");
  expect(await add(second, PHONE, phoneKey().key)).toContain("expired");
  const late = await shownCode(setting);
  person.now += 5 * MINUTE;
  expect(await add(late, another)).toContain("expired");
  expect(guard.state().phones.map(({ name }) => name)).toEqual([PHONE.name]);
});

test("whatever is changed on the way is refused: the chat, its name, the time, a folder, its use, the phone, the key", async () => {
  const setting = await setUp();
  const key = await added(setting);
  const folders = [{ path: "~/projects/app", write: false }];
  const changes: readonly Partial<PhoneAllowance>[] = [
    { threadId: "t-2" },
    { chat: "Another chat" },
    { minutes: 480 },
    { folders: [{ path: "~/notes", write: false }] },
    { folders: [{ path: "~/projects/app", write: true }] },
    { folders: [] },
    { shared: [{ path: "/home/ada/taxes", write: true }] },
  ];
  for (const sent of changes)
    expect(await allow(setting, key, { folders }, sent)).toContain(
      "signature of this device is not right",
    );
  expect(await allow(setting, phoneKey().privateKey)).toContain(
    "signature of this device is not right",
  );
  expect(await allow(setting, key, {}, { phone: "q".repeat(22) })).toContain("was removed");
  expect(setting.guard.state().on).toBe(false);
  expect(setting.logged.filter((line) => line.includes("phone-refused"))).toHaveLength(
    changes.length + 2,
  );
});

test("an allowance counts once, for two minutes, with a number of the phone's own", async () => {
  const setting = await setUp();
  const key = await added(setting);
  const other = { id: "q".repeat(22), name: "iPad" };
  const otherKey = await added(setting, other);
  const once = await number(setting);
  expect(await allow(setting, key, { number: once })).toBeNull();
  await setting.guard.endJob("t-1");
  expect(await allow(setting, key, { number: once })).toContain(
    "took too long, or it was sent twice",
  );
  // One that was refused is used up too.
  const spoiled = await number(setting);
  expect(await allow(setting, key, { number: spoiled }, { minutes: 90 })).toContain("signature");
  expect(await allow(setting, key, { number: spoiled })).toContain("sent twice");
  const late = await number(setting);
  setting.person.now += 2 * MINUTE;
  expect(await allow(setting, key, { number: late })).toContain("took too long");
  expect(
    await allow(setting, otherKey, { phone: other.id, number: await number(setting) }),
  ).toContain("took too long");
  expect(await allow(setting, key, { number: "n".repeat(43) })).toContain("took too long");
  expect(setting.guard.state().on).toBe(false);
});

test("nothing while the screen is locked, and nothing where the guard cannot tell", async () => {
  const setting = await setUp();
  const key = await added(setting);
  setting.person.unlocked = false;
  expect(await allow(setting, key)).toContain("screen is locked");
  setting.person.unlocked = true;
  expect(await allow(setting, key)).toBeNull();
  await setting.guard.stop();
  const blind = await setting.start(undefined);
  expect(await allow({ guard: blind }, key)).toContain("screen is locked");
});

test("nothing while sudo is allowed, by whoever: all chats work as one account", async () => {
  const setting = await setUp();
  const { guard } = setting;
  const key = await added(setting);
  const withSudo = (thread: string) => job(setting, { thread, sudoMinutes: 30 });
  expect(await withSudo("t-9")).toBeNull();
  expect(await allow(setting, key)).toContain("sudo is allowed there now");
  await guard.off();
  expect(await allow(setting, key)).toContain("must be reviewed first");
  await guard.acknowledge(process.pid);
  // Its own sudo too: more time for the job would be more time beside it.
  expect(await withSudo("t-1")).toBeNull();
  expect(await allow(setting, key)).toContain("sudo is allowed there now");
});

test("a folder that leads elsewhere than its name says is allowed only at the computer; a secret one nowhere", async () => {
  const setting = await setUp();
  const { guard, home } = setting;
  const key = await added(setting);
  await symlink(join(home, "projects/app"), join(home, "look"));
  const folder = (path: string) => ({ folders: [{ path, write: false }] });
  expect(await allow(setting, key, folder("~/look"))).toBe(
    "~/look leads to ~/projects/app. Allow this request at the computer",
  );
  expect(await allow(setting, key, folder(join(home, "look")))).toContain("leads to");
  expect(await allow(setting, key, folder("~/.ssh"))).toContain("secrets");
  expect(guard.state().on).toBe(false);
  for (const path of ["~/projects/app/", "~/notes/../projects/app", "~/./notes", "~//notes"])
    expect(await allow(setting, key, folder(path))).toContain("is not the folder's plain name");
  expect(await allow(setting, key, folder("~/projects/app"))).toBeNull();
});

test("a phone that is removed allows nothing more, also with a number it has", async () => {
  const setting = await setUp();
  const { guard } = setting;
  const key = await added(setting);
  const held = await number(setting);
  const remove = () =>
    guard.phone({ ask: { op: "remove", phone: PHONE.id }, publicKey: PUBLIC_KEY });
  expect(await remove()).toEqual({ problem: null });
  expect(await remove()).toEqual({ problem: null });
  expect(guard.state().phones).toEqual([]);
  expect(await allow(setting, key, { number: held })).toContain("was removed");
  expect(
    (await guard.phone({ ask: { op: "number", phone: PHONE.id }, publicKey: PUBLIC_KEY })).problem,
  ).toContain("was removed");
});

test("at most five phones, and a file that cannot be read holds none", async () => {
  const setting = await setUp();
  for (let each = 0; each < 5; each += 1)
    await added(setting, { id: String(each).repeat(22), name: `Phone ${each}` });
  await expect(added(setting, PHONE)).rejects.toThrow();
  // One of them again is no sixth.
  await added(setting, { id: "3".repeat(22), name: "Phone 3" });
  expect(setting.guard.state().phones).toHaveLength(5);
  await setting.guard.stop();
  await writeFile(join(setting.dir, "state", "phones.json"), "{");
  expect((await setting.start(async () => true)).state().phones).toEqual([]);
});

test("what the chat has already is part of what is signed: its time and its folders", async () => {
  const setting = await setUp();
  const { guard, home } = setting;
  const key = await added(setting);
  const taxes = { path: join(home, "taxes"), write: true };
  expect(await job(setting, { minutes: 120, folders: [taxes] })).toBeNull();
  const more = { path: "~/notes", write: false };
  const refused = "already has access there, for longer or with other folders";
  // The folder would be there for as long as the job is, and the job's own would get the phone's time.
  expect(await allow(setting, key, { minutes: 30, folders: [taxes, more] })).toContain(refused);
  expect(await allow(setting, key, { minutes: 480, folders: [more] })).toContain(refused);
  expect(
    await allow(setting, key, { minutes: 480, folders: [{ ...taxes, write: false }, more] }),
  ).toContain(refused);
  expect(guard.state().jobs[0]?.until).toBe("2027-01-02T12:00:00.000Z");
  expect(await allow(setting, key, { minutes: 480, folders: [taxes, more] })).toBeNull();
  expect(guard.state().jobs[0]?.until).toBe("2027-01-02T18:00:00.000Z");
  expect(guard.state().jobs[0]?.folders).toHaveLength(2);
});

test("the folders that agents use there already are part of it too, as the chat can use them from then on", async () => {
  const setting = await setUp();
  const { guard, home } = setting;
  const key = await added(setting);
  const [taxes, notes] = [join(home, "taxes"), join(home, "notes")];
  expect(await guard.shareFolder(process.pid, notes, false, undefined)).toBeNull();
  expect(await job(setting, { thread: "t-9", folders: [{ path: taxes, write: true }] })).toBeNull();
  const refused = "other folders are shared with agents there now";
  const shared = [
    { path: notes, write: false },
    { path: taxes, write: true },
  ];
  expect(await allow(setting, key)).toContain(refused);
  expect(await allow(setting, key, { shared: shared.slice(0, 1) })).toContain(refused);
  expect(
    await allow(setting, key, { shared: shared.map(({ path }) => ({ path, write: false })) }),
  ).toContain(refused);
  expect(await allow(setting, key, { shared })).toBeNull();
  await guard.endJob("t-1");
  // One that is no longer there takes nothing away; one that the chat gets itself is said once.
  await guard.endJob("t-9");
  expect(
    await allow(setting, key, {
      shared: shared.slice(1),
      folders: [{ path: "~/notes", write: false }],
    }),
  ).toBeNull();
});

test("of two phones removed at once neither stays; with a full disk one still allows nothing, and the guard goes on", async () => {
  const setting = await setUp();
  const { guard, dir } = setting;
  const other = { id: "q".repeat(22), name: "iPad" };
  const key = await added(setting);
  await added(setting, other);
  const remove = (phone: string) =>
    guard.phone({ ask: { op: "remove", phone }, publicKey: PUBLIC_KEY });
  const file = join(dir, "state", "phones.json");
  await Promise.all([remove(PHONE.id), remove(other.id)]);
  expect(JSON.parse(await readFile(file, "utf8")).phones).toEqual([]);

  const again = await added(setting);
  const held = await number(setting);
  await chmod(join(dir, "state"), 0o500);
  expect((await remove(PHONE.id)).problem).toContain("could not be saved");
  expect(guard.state().phones).toEqual([]);
  expect(await allow(setting, again, { number: held })).toContain("was removed");
  expect(await allow(setting, key, { number: held })).toContain("was removed");
  const code = await shownCode(setting);
  const { problem } = await guard.phone(await addAsk(code, phoneKey().key, other));
  expect(problem).toContain("could not be saved");
  expect(guard.state().phones).toEqual([]);
  await chmod(join(dir, "state"), 0o700);
});

test("a computer that leaves its server takes nothing from its phones any more", async () => {
  const setting = await setUp();
  const key = await added(setting);
  const held = await number(setting);
  expect(await guardRequest(setting.guard.controlSocket, { op: "forget-phones" })).toMatchObject({
    ok: true,
  });
  expect(setting.guard.state().phones).toEqual([]);
  expect(await allow(setting, key, { number: held })).toContain("was removed");
});

test("over the control socket: the code's secret after the password, the number, and the computer's own words when it says no", async () => {
  const setting = await setUp();
  const socket = setting.guard.controlSocket;
  const shown = await guardRequest(socket, { op: "show-code", pid: process.pid });
  if (!shown.ok) throw new Error(shown.reason);
  const { secret } = shown.body as { secret: string };
  const { key, privateKey } = phoneKey();
  const ask = async (each: object) => {
    const answer = await guardRequest(socket, { op: "phone", ask: each, publicKey: PUBLIC_KEY });
    if (!answer.ok) return answer.reason;
    const { state, ...rest } = answer.body as {
      state: { on: boolean };
      problem: string | null;
      number?: string;
    };
    return { ...rest, on: state.on };
  };
  expect(await ask((await addAsk(secret, key)).ask)).toEqual({ problem: null, on: false });
  expect(await ask({ op: "number", phone: "q".repeat(22) })).toEqual({
    problem: "this device was removed on the computer. Add it again there",
    on: false,
  });
  // Sudo cannot even be said.
  const numbered = (await ask({ op: "number", phone: PHONE.id })) as { number: string };
  const signed = await allowance(setting, privateKey, { number: numbered.number, minutes: 5 });
  expect(await ask({ op: "allow", ...signed, sudoMinutes: 5 })).toBe("not a request");
  expect(await ask({ op: "allow", ...signed })).toEqual({ problem: null, on: true });
  setting.person.password = false;
  expect(await guardRequest(socket, { op: "show-code", pid: process.pid })).toEqual({
    ok: false,
    reason: "the password was not given",
  });
});
