/**
 * What a chat of a harness other than omp came to since it began, with those that helped in it: omp's statistics know of
 * omp's chats alone. It is added up from the chat's file and the transcripts beside it, each read on from where it was
 * read to last. What the chat went back from is counted too: it was paid for.
 */
import { type FileHandle, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { StatsChat } from "@omp-app/contracts";
import type { SessionEntry, Usage } from "@omp-app/contracts/chat";
import { SPENT } from "../chat-program/chat-file";

type Sum = Omit<StatsChat, "subagents">;
/** What a file came to, up to its last whole line. */
interface Read {
  readonly end: number;
  readonly sum: Sum;
}

const NOTHING: Read = {
  end: 0,
  sum: { cost: 0, requests: 0, toolCalls: 0, tokens: 0, unpriced: 0 },
};
/** A file is read so much at a time, and the server does other things between. */
const READ_BYTES = 1 << 20;
const NEWLINE = 10;
/**
 * One of these stands near the beginning of a line that says what a request used: a reply's, a summary's, or one for what
 * was asked beside the chat. In any other it does by chance alone: the rest need not be read as JSON.
 */
const USED = ['"role":"assistant"', '"type":"compaction"', `"customType":"${SPENT}"`];
const HEAD_CHARS = 512;

export class Spending {
  /** By file. A look waits for the one before it, as it goes on from there. */
  readonly #read = new Map<string, Promise<Read>>();

  /** What the chat with this file came to; null while nothing was answered in it. */
  async of(file: string): Promise<StatsChat | null> {
    const beside = file.slice(0, -".jsonl".length);
    const names = await readdir(beside).catch(() => []);
    const [chat, ...helpers] = await Promise.all(
      [
        file,
        ...names.filter((name) => name.endsWith(".jsonl")).map((name) => join(beside, name)),
      ].map((each) => this.#sumOf(each)),
    );
    const worked = helpers.filter(({ requests }) => requests > 0);
    const all = [chat ?? NOTHING.sum, ...worked].reduce(plus);
    return all.requests === 0 ? null : { ...all, subagents: worked.length };
  }

  async #sumOf(file: string): Promise<Sum> {
    const reading = (this.#read.get(file) ?? Promise.resolve(NOTHING)).then((last) =>
      readOn(file, last),
    );
    this.#read.set(file, reading);
    try {
      return (await reading).sum;
    } catch (error) {
      this.#read.delete(file);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return NOTHING.sum;
      throw error;
    }
  }
}

async function readOn(path: string, last: Read): Promise<Read> {
  const file = await open(path);
  try {
    // Made anew since: another chat by the same name.
    let { end, sum } = (await file.stat()).size < last.end ? NOTHING : last;
    for await (const lines of wholeLines(file, end)) {
      end += lines.length;
      sum = lines.toString().split("\n").map(cameTo).reduce(plus, sum);
    }
    return { end, sum };
  } finally {
    await file.close();
  }
}

/** The file from there on, some whole lines at a time; a last one that is still being written is left out. */
async function* wholeLines(file: FileHandle, from: number): AsyncGenerator<Buffer> {
  let held = Buffer.allocUnsafe(READ_BYTES);
  let filled = 0;
  for (let at = from; ; ) {
    if (filled === held.length) held = Buffer.concat([held], 2 * held.length);
    const { bytesRead } = await file.read(held, filled, held.length - filled, at);
    if (bytesRead === 0) return;
    at += bytesRead;
    filled += bytesRead;
    const whole = held.lastIndexOf(NEWLINE, filled - 1) + 1;
    if (whole === 0) continue;
    yield held.subarray(0, whole);
    held.copyWithin(0, whole, filled);
    filled -= whole;
  }
}

/** What a line of a chat's file came to. Only a reply counts as one. */
function cameTo(line: string): Sum {
  const head = line.slice(0, HEAD_CHARS);
  if (!USED.some((mark) => head.includes(mark))) return NOTHING.sum;
  const entry = JSON.parse(line) as SessionEntry;
  const reply =
    entry.type === "message" && entry.message.role === "assistant" ? entry.message : undefined;
  const usage = reply === undefined ? usedBeside(entry) : reply.usage;
  if (reply === undefined && usage === undefined) return NOTHING.sum;
  const cost = usage?.cost.total ?? 0;
  const tokens =
    usage === undefined ? 0 : usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
  return {
    cost,
    requests: reply === undefined ? 0 : 1,
    toolCalls: reply?.content.filter(({ type }) => type === "toolCall").length ?? 0,
    tokens,
    unpriced: cost === 0 && tokens > 0 ? 1 : 0,
  };
}

/** What a request used that is no reply: the summary of the chat, or an answer beside it. */
function usedBeside(entry: SessionEntry): Usage | undefined {
  const { type } = entry;
  const said =
    type === "compaction"
      ? (entry as { readonly harness?: unknown }).harness
      : type === "custom" && entry.customType === SPENT
        ? entry.data
        : undefined;
  return (said as { readonly usage?: Usage } | undefined)?.usage;
}

const plus = (one: Sum, other: Sum): Sum =>
  other === NOTHING.sum
    ? one
    : {
        cost: one.cost + other.cost,
        requests: one.requests + other.requests,
        toolCalls: one.toolCalls + other.toolCalls,
        tokens: one.tokens + other.tokens,
        unpriced: one.unpriced + other.unpriced,
      };
