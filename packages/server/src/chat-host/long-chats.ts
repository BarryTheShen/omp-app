/**
 * `session://<id>` of a very long chat. omp loads that chat's whole file whichever turns are asked for: one of 3.3 GB took
 * the chat that asked for its last three turns 12 seconds and 7 GB of memory, of the 8 it may have. Of a file that long only
 * the newest part is read, and the answer says so. All else about the address stays omp's own.
 */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls";
import type {
  InternalResource,
  InternalUrl,
  ProtocolHandler,
} from "@oh-my-pi/pi-coding-agent/internal-urls/types";
import { buildSessionContext } from "@oh-my-pi/pi-coding-agent/session/session-context";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import {
  renderTranscriptMessages,
  TRANSCRIPT_KINDS,
  TRANSCRIPT_LEVELS,
  type TranscriptDetailRequest,
  type TranscriptDetails,
  type TranscriptViewOptions,
  withoutThinkingDetail,
} from "@oh-my-pi/pi-coding-agent/session/transcript-view";
import { parseJsonlLenientAsync } from "@oh-my-pi/pi-utils";
import { getSessionsDir } from "@oh-my-pi/pi-utils/dirs";

/** How long a chat's file may be for omp to read all of it: one of 290 MB takes a second and 0.8 GB. */
const WHOLE_BYTES = 400 * 1024 * 1024;
/** How much of a longer one is read, from its end. */
const NEWEST_BYTES = 64 * 1024 * 1024;

/** Has the router's `session://` go by those lengths. `folder`: where the chats lie, omp's own place unless a test says. */
export function boundChatReads(
  router: Pick<InternalUrlRouter, "getHandler" | "register"> = InternalUrlRouter.instance(),
  {
    folder,
    whole = WHOLE_BYTES,
    newest = NEWEST_BYTES,
  }: { readonly folder?: string; readonly whole?: number; readonly newest?: number } = {},
): void {
  const own = router.getHandler("session");
  if (own === undefined) return;
  const resolve: ProtocolHandler["resolve"] = async (url, context) => {
    const chat = await chatOf(folder ?? getSessionsDir(), url.rawHost.trim());
    return chat === null || chat.size <= whole
      ? own.resolve(url, context)
      : newestPart(url, chat, newest);
  };
  router.register(Object.create(own, { resolve: { value: resolve } }) as ProtocolHandler);
}

interface ChatOnDisk {
  readonly path: string;
  readonly size: number;
}

/** The chat with this id, or the only one whose id begins so, by its file's name (`<when it began>_<id>.jsonl`). */
async function chatOf(folder: string, id: string): Promise<ChatOnDisk | null> {
  if (id === "") return null;
  const wanted = id.toLowerCase();
  const found: string[] = [];
  // What is no folder has no list.
  for (const project of await readdir(folder).catch(() => []))
    for (const name of await readdir(join(folder, project)).catch(() => []))
      if (name.endsWith(".jsonl") && name.slice(name.lastIndexOf("_") + 1).startsWith(wanted))
        found.push(join(folder, project, name));
  const path =
    found.find((each) => each.endsWith(`_${wanted}.jsonl`)) ??
    (found.length === 1 ? found[0] : undefined);
  return path === undefined ? null : { path, size: (await stat(path)).size };
}

async function newestPart(
  url: InternalUrl,
  { path, size }: ChatOnDisk,
  bytes: number,
): Promise<InternalResource> {
  const asked = askedOf(url);
  const text = await Bun.file(path)
    .slice(size - bytes)
    .text();
  // Its first line began before that, and the last one may still be on its way into the file.
  const entries = await parseJsonlLenientAsync<SessionEntry>(text.slice(text.indexOf("\n") + 1));
  const { messages } = buildSessionContext(entries, undefined, undefined, { transcript: true });
  const { text: shown } = renderTranscriptMessages(messages, {
    ...asked,
    window: undefined,
    title: `# The newest part of chat ${url.rawHost}`,
  });
  const heading = /^.*/.exec(shown)?.[0] ?? "";
  const since = entries[0]?.timestamp.slice(0, 16).replace("T", " ");
  const note = `The chat's file is too long to be read whole (${(size / 1e9).toFixed(1)} GB): this is what was said since ${since} UTC, and its turns are counted from there. What was said before that is found by a search in the file: ${path}`;
  const content = `${heading}\n\n${note}${shown.slice(heading.length)}`;
  return {
    url: url.href,
    content,
    contentType: "text/markdown",
    size: Buffer.byteLength(content, "utf-8"),
    sourcePath: path,
  };
}

/** As omp shows a chat when nothing else is asked for. */
const AS_SAID: TranscriptDetails = {
  user: "full",
  assistant: "full",
  thinking: "omit",
  call: "normal",
  result: "omit",
};

/** What stands behind the address's `?`, as omp's own handler takes it (`internal-urls/session-protocol.ts`). */
function askedOf({
  searchParams,
}: InternalUrl): Pick<TranscriptViewOptions, "budget" | "detail" | "turns"> {
  const [budget, detail, turns] = ["budget", "detail", "turns"].map((name) =>
    searchParams.get(name),
  );
  return {
    budget: budget == null ? Number.POSITIVE_INFINITY : budgetOf(budget),
    detail:
      detail == null
        ? budget == null
          ? AS_SAID
          : withoutThinkingDetail("auto")
        : withoutThinkingDetail(detailOf(detail)),
    turns: turns == null ? undefined : turnsOf(turns),
  };
}

function budgetOf(text: string): number {
  if (/^\d{3,}$/.test(text)) return Number(text);
  throw new Error(`session:// takes a budget as a number of letters, like 4000, not "${text}".`);
}

/** One turn, or those from one to another; the last is -1. */
function turnsOf(text: string): number | readonly [number, number] {
  const [, from, to] = /^(-?\d+)(?:,(-?\d+))?$/.exec(text.trim()) ?? [];
  if (from === undefined)
    throw new Error(
      `session:// takes turns as one, like -1, or as a range, like -5,-1, not "${text}".`,
    );
  return to === undefined ? Number(from) : [Number(from), Number(to)];
}

/** One level for all, one for some kinds (`user:full`), or both, with commas between. */
function detailOf(text: string): TranscriptDetailRequest {
  const levels = text.split(",").map((part) => {
    const [name = "", kind] = part.split(":").reverse();
    const level = TRANSCRIPT_LEVELS.find((each) => each === name);
    if (
      level === undefined ||
      (kind !== undefined && !TRANSCRIPT_KINDS.some((each) => each === kind))
    )
      throw new Error(
        `session:// has no detail "${part}": the levels are ${TRANSCRIPT_LEVELS.join(", ")}, for all or for one of ${TRANSCRIPT_KINDS.join(", ")}, like brief,user:full.`,
      );
    return { kind, level };
  });
  const ofAll = levels.find(({ kind }) => kind === undefined)?.level ?? "auto";
  return Object.fromEntries(
    TRANSCRIPT_KINDS.map((kind) => [
      kind,
      levels.find((each) => each.kind === kind)?.level ?? ofAll,
    ]),
  );
}
