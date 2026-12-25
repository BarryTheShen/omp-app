import { expect } from "bun:test";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Which } from "./desktop";
import { type Server, serverHas } from "./server";
import { world } from "./world";

/** More chats than the list's first page holds (a hundred), and two from long before them. */
async function seed(server: Server): Promise<void> {
  const bucket = join(
    server.root,
    "agent/sessions",
    `-${server.folder.slice(1).replace(/[/\\:]/g, "-")}`,
  );
  await mkdir(bucket, { recursive: true });
  const write = async (at: number, text: string): Promise<void> => {
    const when = new Date(Date.UTC(2026, 8, 1) + at * 3_600_000);
    const [stamp, id] = [
      when.toISOString(),
      `01a00000-0000-7000-8000-${String(at).padStart(12, "0")}`,
    ];
    const message = { role: "user", content: [{ type: "text", text }], timestamp: when.getTime() };
    const lines = [
      { type: "session", version: 3, id, timestamp: stamp, cwd: server.folder },
      { type: "message", id: "e000000", parentId: null, timestamp: stamp, message },
    ];
    const file = join(bucket, `${stamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
    await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    await utimes(file, when, when);
  };
  await write(1, "Long ago, about boats");
  await write(2, "Long ago, about trains");
  for (let at = 3; at < 108; at += 1) await write(at, `Seeded chat ${at}`);
}

const check = world({ server: { before: seed, env: { PI_NO_TITLE: "1" } } });
const row = (name: RegExp): Which => ({ kind: "ChatListRow", name });
const BOATS = /^Long ago, about boats/;
const TRAINS = /^Long ago, about trains/;

check("an old chat that only a search finds can be renamed and deleted", async ({ app }) => {
  await app.one(row(/^Seeded chat 107/), 20_000);
  expect(await app.all(row(BOATS))).toEqual([]);
  await app.press({ name: "Search chats" });
  app.type("long ago");
  await app.press(row(BOATS), { button: 3 });
  await app.press({ says: "Rename", top: true });
  await app.one({ name: "Rename", kind: /Field|TextInput/ });
  app.key("ctrl+a");
  app.type("Long ago, about ships");
  app.key("Return");
  await app.press(row(/^Long ago, about ships/), { button: 3 });
  await app.press({ says: /^Delete/, top: true });
  await app.press({ says: "Delete", kind: /Button/, top: true });
  await app.gone(row(/^Long ago, about ships/));
  await app.one(row(TRAINS));
});

if (serverHas("host.sessions-with-pinned"))
  check(
    "a pinned chat stands in Pinned however old it is, and after a restart too",
    async ({ app }) => {
      await app.press({ name: "Search chats" });
      app.key("ctrl+a");
      app.type("long ago");
      const trains = await app.still(row(TRAINS));
      app.move(trains.x + 40, trains.y + trains.h / 2);
      await app.press({ name: /^Pin/, in: trains, at: 0 });
      await app.press({ name: "Search chats" });
      app.key("ctrl+a");
      app.key("BackSpace");
      await app.one(row(/^Seeded chat 107/));
      await app.one(row(TRAINS));
      await app.quit();
      await app.start();
      await app.one(row(/^Seeded chat 107/), 20_000);
      await app.one(row(TRAINS));
    },
  );
