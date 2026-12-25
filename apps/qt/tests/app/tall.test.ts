import { expect } from "bun:test";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Desktop, type Item, STILL_MS } from "./desktop";
import { railButton } from "./line";
import { type Server, until } from "./server";
import { world } from "./world";

const each = (count: number, line: (n: number) => string): string =>
  Array.from({ length: count }, (_, n) => line(n)).join("\n");
const code = `\`\`\`ts\n${each(300, (n) => `  const row${n} = place(${n}); // the list keeps the rows beside it`)}\n\`\`\``;
const table = `| file | what | how |\n| --- | --- | --- |\n${each(220, (n) => `| \`src/row${n}.ts\` | the list keeps its rows as a panel opens beside it | **row ${n}** stays where it is |`)}`;

/** A chat whose answers are several screens tall each. */
async function seed(server: Server): Promise<void> {
  const bucket = `-${server.folder.slice(1).replace(/[/\\:]/g, "-")}`;
  const folder = join(server.root, "agent/sessions", bucket);
  await mkdir(folder, { recursive: true });
  const id = "01a00000-0000-7000-8000-00000000000a";
  const when = new Date(Date.now() - 3_600_000);
  const timestamp = when.toISOString();
  const cwd = server.folder;
  const lines: object[] = [{ type: "session", version: 3, id, timestamp, cwd }];
  const name = (n: number): string => `e${String(n).padStart(6, "0")}`;
  for (let n = 1; n <= 12; n += 1) {
    const text = n % 2 === 1 ? `Tall answers ${n}` : n % 4 === 0 ? code : table;
    const said = { content: [{ type: "text", text }], timestamp: when.getTime() + n };
    const message =
      n % 2 === 1
        ? { role: "user", ...said }
        : { role: "assistant", provider: "fake", model: "fake-model", stopReason: "stop", ...said };
    const parentId = n === 1 ? null : name(n - 1);
    lines.push({ type: "message", id: name(n), parentId, timestamp, message });
  }
  const file = join(folder, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
  await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  await utimes(file, when, when);
}

const check = world({
  server: { before: seed, env: { PI_NO_TITLE: "1" } },
  size: [2560, 1370],
});

/** How much of the tall code over the chat's upper edge is above it, 0 to 1; undefined: none stands there. */
async function above(app: Desktop, chat: Item): Promise<number | undefined> {
  const tall = (await app.see()).find(
    (one) =>
      one.kind === "TextEdit" && one.h > 2 * chat.h && one.y < chat.y && one.y + one.h > chat.y,
  );
  return tall === undefined ? undefined : (chat.y - tall.y) / tall.h;
}

// The list let go of the rows around it and made them again with every change of its width: 0.3 to 0.5 s each time.
check(
  "a panel beside a chat read in the middle of a tall answer opens, is dragged and closes at once",
  async ({ app }) => {
    await app.press({ kind: "ChatListRow", name: /^Tall answers/ }, { withinMs: 30_000 });
    const chat = await app.one({ id: "transcript" });
    const read = await until(
      "the middle of tall code",
      async () => {
        app.wheel(chat, -6);
        await app.settle();
        const share = await above(app, chat);
        return share !== undefined && share > 0.3 && share < 0.7 ? share : undefined;
      },
      40_000,
    );
    const over: string[] = [];
    const did = async (name: string, doing: () => Promise<void> | void): Promise<void> => {
      await app.stood();
      await doing();
      await app.settle();
      // The place is put back for 0.4 s after the last change.
      await Bun.sleep(600);
      const still = await app.stood();
      if (still > STILL_MS) over.push(`${name}: stood still ${still} ms`);
      expect(Math.abs(((await above(app, chat)) ?? 9) - read)).toBeLessThan(0.02);
    };
    await did("opened", () => app.press(railButton("Usage")));
    const edge = await app.one({ name: /Resize the side panel/ });
    const x = edge.x + edge.w / 2;
    await did("narrower", () => app.drag([x, 700], [x - 500, 700]));
    await did("wider", () => app.drag([x - 500, 700], [x, 700]));
    await did("closed", () => app.press(railButton("Usage")));
    expect(over).toEqual([]);
  },
  120_000,
);
