/**
 * A pi chat as its server has it: its program in a process of its own, a model on this computer, folders of its own. pi runs
 * in a container only (`in-container.sh`): elsewhere its tests are passed over.
 */
import { test as everywhere, expect } from "bun:test";
import { copyFile, mkdtemp, readdir } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import type {
  ChatEvent,
  ChatHostMethod,
  ChatHostMethodMap,
  HostRequest,
  SavedSecret,
} from "@omp-app/contracts/chat-host";
import { CHAT_HOST_PI_ARG } from "@omp-app/contracts/chat-host/args";
import { ChatHostClient } from "../../src/chat-program/client";
import type { MadeServers } from "./made-servers";
import { type Asked, type Reply, startModel } from "./model";
import { TOLD, type Told } from "./pi";

export const test = everywhere.skipIf(process.env.PI_TRY !== "container");
/** The folder of the person whose chats these are. */
export const HOME = homedir();
/** What starts a chat: from its source, or the program compiled for the tests, where the container is given its folder. */
export const COMMAND: readonly string[] =
  process.env.TRY_PI_COMPILED === undefined
    ? [process.execPath, join(import.meta.dir, "main.ts")]
    : [process.env.TRY_PI_COMPILED, CHAT_HOST_PI_ARG];

const open: (() => unknown)[] = [];
export async function endAll(): Promise<void> {
  for (const end of open.splice(0).reverse()) await end();
}

export interface Given extends Partial<Omit<Told, "url">> {
  readonly program?: readonly string[];
  readonly env?: Record<string, string>;
  /** What the person has saved; left out, the server says nothing of it. */
  readonly secrets?: readonly SavedSecret[];
  /** Their MCP servers; left out, the server runs none. */
  readonly mcp?: MadeServers;
  /** What the server says to anything else the chat asks of it; undefined: that there is none. */
  readonly answers?: (request: HostRequest) => unknown;
}

export async function until(check: () => unknown, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${check}`);
    await Bun.sleep(10);
  }
}

/** A chat's folders and its model. */
export async function place(answer: (asked: Asked, nth: number) => Reply | Promise<Reply>) {
  const root = await mkdtemp(join(tmpdir(), "pi-try-"));
  const model = startModel(answer);
  open.push(() => model.stop());
  const chats = join(root, "chats", "pi", "sessions");
  const folder = join(root, "work");
  await Bun.write(join(folder, "notes.txt"), "the notes\n");
  /** The chat's program; `saved`: the chat it goes on with. */
  const start = async (given: Given = {}, saved?: string) => {
    const { program = COMMAND, env = {}, secrets, mcp, answers, ...rest } = given;
    const log = join(root, `${crypto.randomUUID()}.log`);
    const told: Told = { url: model.url, window: 100_000, settings: {}, ...rest };
    const child = Bun.spawn([...program, chats, ...(saved === undefined ? [] : [saved])], {
      cwd: folder,
      env: {
        ...process.env,
        ...env,
        [TOLD]: JSON.stringify(told),
        TRY_PI_FETCHED: log,
      } as Record<string, string>,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    open.push(async () => {
      child.kill("SIGKILL");
      await child.exited;
    });
    const events: ChatEvent[] = [];
    const client = new ChatHostClient({
      writeLine: (line) => {
        child.stdin.write(line);
        void child.stdin.flush();
      },
      onChunk: (listener) => {
        void (async () => {
          for await (const chunk of child.stdout) listener(chunk);
        })();
        return () => undefined;
      },
      onClose: (listener) => {
        void child.exited.then(() => listener());
        return () => undefined;
      },
    });
    client.onEvent((event: ChatEvent) => {
      events.push(event);
      if (event.type === "tool_cancel") mcp?.stopped.push(event.requestId);
    });
    client.onRequest(async (request) => {
      if (request.method === "app.secrets" && secrets !== undefined)
        return request.params.known === null
          ? { version: "1", hiding: true, secrets }
          : new Promise(() => undefined);
      if (mcp !== undefined && request.method.startsWith("app.mcp_")) return mcp.answer(request);
      const answer = answers?.(request);
      if (answer !== undefined) return answer;
      throw new Error("There is none.");
    });
    const hello = await client.hello;
    const ask = <M extends ChatHostMethod>(method: M, params: ChatHostMethodMap[M]["params"]) =>
      client.request(method, params) as Promise<ChatHostMethodMap[M]["result"]>;
    const settled = (): Promise<void> => until(async () => (await ask("get_state", {})).isSettled);
    const count = (type: ChatEvent["type"]): number =>
      events.filter((event) => event.type === type).length;
    /** Waits until a tool runs. */
    const inTool = (): Promise<void> =>
      until(() => count("tool_execution_start") > count("tool_execution_end"));
    return {
      child,
      client,
      hello,
      events,
      ask,
      settled,
      inTool,
      /** Every address it asked, once. */
      fetched: async (): Promise<string[]> => {
        const asked = await Bun.file(log)
          .text()
          .catch(() => "");
        const addresses = asked.split("\n").filter((address) => address !== "");
        return [...new Set(addresses.map((each) => each.replace("/chat/completions", "")))];
      },
      file: hello.session.file as string,
      /** Says something and waits until all is answered. */
      say: async (text: string, images?: ChatHostMethodMap["prompt"]["params"]["images"]) => {
        await ask("prompt", { text, ...(images === undefined ? {} : { images }) });
        await settled();
      },
      /** Ends it as its server does. */
      end: async (): Promise<number> => {
        child.stdin.end();
        return child.exited;
      },
    };
  };
  return { root, folder, chats, model, start };
}

/** The entries of a chat's file. */
export const entriesOf = async (file: string) =>
  (await Bun.file(file).text())
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));

export const listing = (folder: string): Promise<string[]> =>
  readdir(folder, { recursive: true }).catch(() => []);

/**
 * The same message to the chat that runs and to one that goes on from its file: the model is to be asked the same. What the
 * last request held.
 */
export async function asksTheSame(
  at: Awaited<ReturnType<typeof place>>,
  running: Awaited<ReturnType<typeof at.start>>,
  given: Given,
  text: string,
): Promise<readonly string[]> {
  const copy = join(dirname(running.file), "copy.jsonl");
  await copyFile(running.file, copy);
  const from = at.model.asked.length;
  await running.say(text);
  const live = at.model.asked.slice(from);
  const anew = await at.start(given, copy);
  await anew.say(text);
  const again = at.model.asked.slice(from + live.length);
  const unnamed = (asked: readonly Asked[]) =>
    JSON.stringify(
      asked.map(({ body }) => [body.prompt_cache_key, body.messages, body.tools]),
    ).replace(/call_\w+/g, "c");
  // A summary, which may come first, carries no id.
  expect(live.at(-1)?.body.prompt_cache_key).toBe(running.hello.session.id);
  expect(unnamed(again)).toBe(unnamed(live));
  await anew.end();
  return again.at(-1)?.lines ?? [];
}

/** A picture of one colour, that wide and high. */
export function picture(width: number, height: number) {
  const chunk = (kind: string, data: Uint8Array): Buffer => {
    const named = Buffer.concat([Buffer.from(kind), data]);
    const whole = Buffer.alloc(named.length + 8);
    whole.writeUInt32BE(data.length, 0);
    named.copy(whole, 4);
    whole.writeUInt32BE(Bun.hash.crc32(named), named.length + 4);
    return whole;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3, 200);
  row[0] = 0;
  const bytes = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk("IEND", new Uint8Array()),
  ]);
  return { type: "image" as const, data: bytes.toString("base64"), mimeType: "image/png" };
}
