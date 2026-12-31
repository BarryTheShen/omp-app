import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { REMEMBERED_SENDS, TakenSends } from "./taken-sends";

const scratch = join(globalThis.process.cwd(), ".data", `taken-sends-${crypto.randomUUID()}`);
beforeAll(() => mkdir(scratch, { recursive: true }));
afterAll(() => rm(scratch, { recursive: true, force: true }));

const never = () => {
  throw new Error("nothing repeats here");
};
const open = (file: string, safe: () => Promise<void> = async () => undefined) =>
  new TakenSends(file, safe, (error) => {
    throw error;
  });

test("a send that failed goes again, and none is kept of it", async () => {
  const file = join(scratch, "failed.json");
  const sends = open(file);
  await expect(sends.once("a", () => Promise.reject(new Error("no")), never)).rejects.toThrow("no");
  expect(await sends.once("a", async () => "yes", never)).toBe("yes");
  await sends.written();
  let repeats = 0;
  const next = open(file);
  expect(await next.once("a", never, () => repeats++)).toBe("yes");
  expect(repeats).toBe(1);
});

test("a message is said to be here only once it is kept itself", async () => {
  const file = join(scratch, "safe.json");
  const { promise, resolve } = Promise.withResolvers<void>();
  const sends = open(file, () => promise);
  await sends.once("a", async () => ({ resultFollows: true }), never);
  await Bun.sleep(5);
  expect(await Bun.file(file).exists()).toBe(false);
  resolve();
  await sends.written();
  expect(await open(file).once("a", never, () => undefined)).toEqual({ resultFollows: true });
});

test("a command's output is given to a repeat, and not kept for the next server", async () => {
  const file = join(scratch, "output.json");
  const sends = open(file);
  const output = { output: "x".repeat(50_000) };
  await sends.once("bash", async () => output, never, false);
  await sends.once("prompt", async () => ({ resultFollows: true }), never);
  expect(await sends.once("bash", never, () => undefined, false)).toBe(output);
  await sends.written();
  expect(Bun.file(file).size).toBeLessThan(200);
});

test("the last ones are kept, the oldest go; a file that cannot be read is set aside", async () => {
  const file = join(scratch, "many.json");
  const sends = open(file);
  const ids = Array.from({ length: REMEMBERED_SENDS + 2 }, (_, at) => `send-${at}`);
  for (const id of ids) await sends.once(id, async () => null, never);
  await sends.written();
  const next = open(file);
  let sent = 0;
  const again = (id: string | undefined) =>
    next.once(
      id ?? "",
      async () => {
        sent += 1;
      },
      () => undefined,
    );
  await again(ids.at(-1));
  await again(ids[2]);
  expect(sent).toBe(0);
  await again(ids[1]);
  expect(sent).toBe(1);
  await next.written();

  await Bun.write(file, "{ half");
  const failed: unknown[] = [];
  const after = new TakenSends(
    file,
    async () => undefined,
    (error) => failed.push(error),
  );
  expect(await after.once("new", async () => 1, never)).toBe(1);
  await after.written();
  expect(failed).toHaveLength(1);
  expect((await readdir(scratch)).some((name) => name.startsWith("many.json.unreadable"))).toBe(
    true,
  );
  expect(await open(file).once("new", never, () => undefined)).toBe(1);
});

test("what no page sends again any more leaves the file, with the pictures a Stop gave back", async () => {
  const file = join(scratch, "days.json");
  const sentHoursAgo = (hours: number) =>
    `send-${(Date.now() - hours * 60 * 60_000).toString(36)}-${hours}`;
  const stopped = { steering: [{ text: "look", images: [{ data: "x".repeat(50_000) }] }] };
  const sends = open(file);
  await sends.once(sentHoursAgo(30), async () => stopped, never);
  const recent = sentHoursAgo(20);
  await sends.once(recent, async () => ({ resultFollows: true }), never);
  await sends.written();
  expect(Bun.file(file).size).toBeLessThan(200);
  expect(await open(file).once(recent, never, () => undefined)).toEqual({ resultFollows: true });
});
