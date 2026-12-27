import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Desktop, type Item, inside, keep } from "./desktop";
import { chatFiles } from "./line";
import { madeFiles, make } from "./made";
import { Server, until } from "./server";

/**
 * What a person has after months of it: a chat of thousands of entries and hundreds of threads. `OMP_TEST_DATA` holds a
 * copy: `threads/` as a server keeps them, and `chats/<id>.jsonl`, the chat that owns them. `made`, or `made:<seed>`, is
 * made-up data of that size (`made.ts`), so these tests run on any machine.
 */
const DATA = data(process.env.OMP_TEST_DATA ?? "");
function data(given: string): string {
  const made = /^made(?::(\d+))?$/.exec(given);
  if (made === null) return given;
  const folder = mkdtempSync(join(tmpdir(), "desk-made-"));
  make(folder, Number(made[1] ?? 1));
  return folder;
}
export const HAS_OWN =
  existsSync(join(DATA, "chats")) && readdirSync(join(DATA, "chats")).length > 0;
export const OWN_SIZE = [2560, 1370] as const;
const TITLE = "The long chat";

export interface Own {
  readonly app: Desktop;
  readonly server: Server;
  close(): Promise<void>;
}

/** The app in a window as large as theirs, with that data, the long chat in front. */
export async function openOwn(): Promise<Own> {
  const server = await Server.start({ files: madeFiles() });
  // A first chat, for the folder the server keeps its chats in.
  const app = await Desktop.open(server, { size: OWN_SIZE });
  await app.newChat();
  await app.say("hello");
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
  const first = await until("the first chat's file", () => chatFiles(server)[0], 20_000);
  await server.halt();
  await cp(join(DATA, "threads"), join(server.root, "data/threads"), { recursive: true });
  for (const name of readdirSync(join(DATA, "chats"))) {
    const text = readFileSync(join(DATA, "chats", name), "utf8").replace(
      "@@FOLDER@@",
      server.folder,
    );
    const file = join(first.path, "..", `2026-10-29T05-48-34-754Z_${name}`);
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, text);
    await utimes(file, new Date(), new Date());
  }
  await server.run();
  try {
    await app.press({ kind: "ChatListRow", name: new RegExp(TITLE) }, { withinMs: 60_000 });
    const chat = await app.one({ id: "transcript" });
    await until("its words", async () => filled(await app.see(), chat) > 0.15, 60_000);
  } catch (failure) {
    await keep(app, "own opening");
    throw failure;
  }
  return {
    app,
    server,
    close: async () => {
      await app.quit();
      await server.stop();
    },
  };
}

/** How much of a place has something in it, by the rows of 40 px that hold words or a picture. */
export function filled(items: readonly Item[], place: Item): number {
  const rows = new Set<number>();
  for (const item of items) {
    if (!inside(place, item) || (item.text ?? "").trim() === "") continue;
    const at = item.seen ?? item;
    for (let y = Math.floor(at.y / 40); y <= Math.floor((at.y + at.h) / 40); y += 1) rows.add(y);
  }
  return rows.size / Math.ceil(place.h / 40);
}
