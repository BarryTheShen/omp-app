import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  BadLine as Line,
  LineName,
  Weather,
} from "../../../../packages/server/test/bad-line/bad-line";
import { Desktop, type Item, keep, type Which } from "./desktop";
import { NAME_AT } from "./front";
import { Server, until } from "./server";

/** The tests' lines are the web suite's (`packages/server/test/bad-line`), at `OMP_TEST_LINES` where the suite runs apart. */
const { BadLine, LINES } = (await import(
  process.env.OMP_TEST_LINES ?? "../../../../packages/server/test/bad-line/bad-line"
)) as typeof import("../../../../packages/server/test/bad-line/bad-line");

export type { LineName };
export { LINES };

/** No line at all: what is made ready before the measuring goes at full speed. */
const CLEAR: Weather = { delayMs: 0, bytesPerSecond: 1e9 };
/** The line a file is run on that has none of its own: `OMP_TEST_LINE`, else none at all. */
export const USUAL: Weather = LINES[process.env.OMP_TEST_LINE as LineName] ?? CLEAR;

/** The line between a test's app and its server (`ServerOptions.line`), at full speed until it is made another. */
export const lineTo = (server: Server): Promise<Line> =>
  BadLine.start({
    listen: { host: NAME_AT, port: server.door },
    to: { host: "127.0.0.1", port: server.door },
    weather: CLEAR,
    // The same packets are lost in every run, so two versions compare; another number is another evening.
    seed: Number(process.env.BAD_LINES_SEED ?? 1),
  });

/** The name of the chat everything is done in. */
export const FIRST = "The first chat";
export const THREAD = "A thread to read";
export const LONG_TURN = 120;

/** Opens the menu of a chat's row: a chat has one as soon as the server has written it down. */
export async function menuOf(app: Desktop, row: Which, withinMs = 30_000): Promise<void> {
  await until(
    "the menu of the chat's row",
    async () => {
      await app.press(row, { button: 3 });
      return (await app.settle(1_000)).some((item) => item.text === "Rename");
    },
    withinMs,
  );
}

export interface OverLine {
  readonly app: Desktop;
  readonly server: Server;
  readonly line: Line;
  readonly name: LineName | "none";
}

/** The chats' files on the server, by what each says. */
export function chatFiles(server: Server): { path: string; text: string }[] {
  const folder = join(server.root, "agent/sessions");
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => /^[^/]+\/[^/]+\.jsonl$/.test(name))
    .map((name) => ({ path: join(folder, name), text: readFileSync(join(folder, name), "utf8") }));
}

/** How many times a person said `words` in any chat on the server. */
export const saidOnServer = (server: Server, words: string): number =>
  chatFiles(server)
    .flatMap(({ text }) => text.split("\n"))
    .filter((line) => line.includes(words) && /"role":"user"/.test(line)).length;

/** How many entries of the server's threads hold `words`. */
export function writtenOnServer(server: Server, words: string): number {
  const folder = join(server.root, "data/threads");
  if (!existsSync(folder)) return 0;
  return (
    readdirSync(folder)
      .filter((name) => name.endsWith(".jsonl"))
      .flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n"))
      // A thread opened with the words has them as its name.
      .filter((line) => new RegExp(`"(?:text|title)":${JSON.stringify(words)}`).test(line)).length
  );
}

/** Chats that were there before: thirty short ones and one of a long turn, beside those of the first chat. */
export async function seedChats(server: Server): Promise<void> {
  const first = await until("the first chat's file", () => chatFiles(server)[0], 20_000);
  const bucket = join(first.path, "..");
  await mkdir(bucket, { recursive: true });
  const usage = {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  const base = { api: "openai-completions", provider: "fake", model: "fake-model", usage };
  const write = async (at: number, title: string, messages: object[]): Promise<void> => {
    const id = `01a${String(at).padStart(5, "0")}-0000-7000-8000-000000000001`;
    const stamp = new Date(Date.UTC(2026, 9, 1, 0, at)).toISOString();
    const lines: object[] = [
      { type: "session", version: 3, id, timestamp: stamp, cwd: server.folder, title },
    ];
    let parent: string | null = null;
    for (const [n, message] of messages.entries()) {
      const entry = `e${String(n).padStart(6, "0")}`;
      lines.push({ type: "message", id: entry, parentId: parent, timestamp: stamp, message });
      parent = entry;
    }
    const file = join(bucket, `${stamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
    await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    await utimes(file, new Date(stamp), new Date(stamp));
  };
  const user = (text: string) => ({
    role: "user",
    content: [{ type: "text", text }],
    timestamp: 1,
  });
  const said = (text: string) => ({
    ...base,
    role: "assistant",
    content: [{ type: "text", text }],
    stopReason: "stop",
    timestamp: 1,
  });
  for (let at = 1; at <= 30; at += 1)
    await write(at, `Seeded chat ${at}`, [
      user(`Seeded chat ${at}`),
      said(`Reply of seeded chat ${at}`),
    ]);
  await write(31, "Run the long job", [
    user("Run the long job"),
    ...Array.from({ length: LONG_TURN }, (_, step) => [
      {
        ...base,
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: `call_${step}`,
            name: "bash",
            arguments: { command: `echo step-${step}` },
          },
        ],
        stopReason: "toolUse",
        timestamp: 1,
      },
      {
        role: "toolResult",
        toolCallId: `call_${step}`,
        toolName: "bash",
        content: [{ type: "text", text: `step-${step}` }],
        isError: false,
        timestamp: 1,
      },
    ]).flat(),
    said(`All ${LONG_TURN} steps are done.`),
  ]);
}

/** A row of the chat list, by its chat's name. */
export const chatRow = (name: string): Which => ({
  kind: "ChatListRow",
  name: new RegExp(`^${name}(?:,|$)`),
});
/** The names of the workspaces in the chat list, from its first to its last. */
export async function workspaces(app: Desktop): Promise<string[]> {
  const list = await app.one({ id: "chat-list" });
  const chats = (await app.all({ text: "Chats", in: list }))[0]?.y ?? 10_000;
  return (await app.all({ kind: "Label", in: list }))
    .filter((item) => item.y < chats && item.x > 30 && item.x < 60)
    .sort((a, b) => a.y - b.y)
    .map((item) => item.text ?? "");
}
export const railButton = (panel: string): Which => ({
  kind: /RailButton|ToolButton/,
  name: new RegExp(`^${panel}(?:,|$)`),
  top: true,
});

/**
 * An app over the line `name` as the owner's looks at its worst: a chat beside it pours out text the whole time. A chat
 * with a thread, thirty old ones and one with a long turn were there before.
 */
export async function overLine(
  name: LineName | "none",
  size: readonly [number, number] = [1600, 900],
): Promise<OverLine> {
  const server = await Server.start({
    line: true,
    files: { "README.md": "# Read me\n\nWords to read.\n", "src/main.ts": "export {};\n" },
    env: {
      OMP_APP_BROWSER_PORT: "0",
      OMP_APP_BROWSER_NO_SANDBOX: "1",
      OMP_APP_CHROME: process.env.OMP_TEST_CHROME ?? "",
    },
  });
  const line = await lineTo(server);
  const app = await Desktop.open(server, { size });
  try {
    await furnish(app, server);
    if (name !== "none") await pourOut(app);
    line.become(name === "none" ? USUAL : LINES[name]);
  } catch (failure) {
    await keep(app, `opening ${name}`);
    throw failure;
  }
  return { app, server, line, name };
}

/** What was there before: a chat with a thread, thirty old ones and one with a long turn. */
async function furnish(app: Desktop, server: Server): Promise<void> {
  await app.newChat();
  await app.one({ id: "model", name: /Fake Model/ }, 20_000);
  await app.say("hello");
  await app.one({ text: "pong", in: await app.transcript() }, 30_000);
  await seedChats(server);
  await app.press(railButton("Workbench"));
  const box = await app.one({ kind: "TextArea", name: /Workbench/ });
  await app.press(box);
  app.type(THREAD);
  app.key("Return");
  await app.one({ kind: "TextArea", name: "Write in the thread" }, 20_000);
  await app.settle();
  await app.press({ kind: "PanelButton", name: "Threads" });
  await app.press(railButton("Workbench"));
  // Its own name stays, where omp gives a chat a title of its own at some reply.
  await menuOf(app, { kind: "ChatListRow", at: 0 });
  await app.press({ says: "Rename", top: true });
  await app.one({ name: "Rename", kind: /Field|TextInput/ });
  app.key("ctrl+a");
  app.type(FIRST);
  app.key("Return");
  await app.one(chatRow(FIRST), 20_000);
  await until(
    "the old chats",
    async () => (await app.all(chatRow("Seeded chat 30"))).length > 0,
    30_000,
  );
}

/** A chat of its own that never rests, in the window beside the first. */
async function pourOut(app: Desktop): Promise<void> {
  await app.newChat();
  await app.press(await app.box());
  app.type(
    '!for i in $(seq 1 6000); do echo "line $i $(head -c 90 /dev/urandom | base64 -w0)"; sleep 0.1; done',
  );
  app.key("Return");
  await app.one({ name: "Stop the command", top: true }, 30_000);
  app.key("ctrl+shift+o");
  await until("two windows", async () => (await app.windows()).length === 2);
  await app.press(chatRow(FIRST));
  await app.one({ text: "hello", kind: "Rich" }, 20_000);
  await Bun.sleep(2_000);
}

export async function close({ app, server, line }: OverLine): Promise<void> {
  await app.quit();
  await line.close();
  await server.stop();
}

/** The chat done in: the window on the right, or the only one. */
export async function front(app: Desktop): Promise<Item> {
  const all = await app.all({ id: "transcript" });
  const right = all.sort((a, b) => b.x - a.x)[0];
  if (right === undefined) throw new Error("no chat in front");
  return right;
}
