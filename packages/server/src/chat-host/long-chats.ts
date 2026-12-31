/**
 * `session://<id>` where omp's own way to it does not do. All else about the address stays omp's.
 *
 * - Of a very long chat. omp loads that chat's whole file whichever turns are asked for: one of 3.3 GB took the chat that
 *   asked for its last three turns 12 seconds and 7 GB of memory, of the 8 it may have. Of a file that long only the newest
 *   part is read, and the answer says so.
 * - Of a chat that another program runs: omp looks among its own alone.
 */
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
import { getSessionsDir } from "@oh-my-pi/pi-utils/dirs";
import {
  type ChatOnDisk,
  chatById,
  chatFolders,
  NEWEST_BYTES,
  newestEntries,
  saidIn,
  turnsOf,
} from "../chat-program/said-in";

/** How long a chat's file may be for omp to read all of it: one of 290 MB takes a second and 0.8 GB. */
const WHOLE_BYTES = 400 * 1024 * 1024;

/**
 * Has the router's `session://` go by that. `folder`: where omp's chats lie, its own place unless a test says; `others`:
 * where every program's do.
 */
export function boundChatReads(
  router: Pick<InternalUrlRouter, "getHandler" | "register"> = InternalUrlRouter.instance(),
  {
    folder,
    others = chatFolders(process.env),
    whole = WHOLE_BYTES,
    newest = NEWEST_BYTES,
  }: {
    readonly folder?: string;
    readonly others?: readonly string[];
    readonly whole?: number;
    readonly newest?: number;
  } = {},
): void {
  const own = router.getHandler("session");
  if (own === undefined) return;
  const resolve: ProtocolHandler["resolve"] = async (url, context) => {
    const id = url.rawHost.trim();
    const chat = await chatById([folder ?? getSessionsDir()], id);
    if (chat !== null && chat.size > whole) return newestPart(url, chat, newest);
    const other = chat === null ? await chatById(others, id) : null;
    return other === null ? own.resolve(url, context) : fromAnotherProgram(url, other, newest);
  };
  router.register(Object.create(own, { resolve: { value: resolve } }) as ProtocolHandler);
}

/** What the address gives. */
const resource = (url: InternalUrl, path: string, content: string): InternalResource => ({
  url: url.href,
  content,
  contentType: "text/markdown",
  size: Buffer.byteLength(content, "utf-8"),
  sourcePath: path,
});

async function fromAnotherProgram(
  url: InternalUrl,
  chat: ChatOnDisk,
  bytes: number,
): Promise<InternalResource> {
  const turns = url.searchParams.get("turns");
  const asked = turns === null ? undefined : turnsOf(turns);
  return resource(url, chat.path, await saidIn(chat, url.rawHost, asked, bytes));
}

async function newestPart(
  url: InternalUrl,
  chat: ChatOnDisk,
  bytes: number,
): Promise<InternalResource> {
  const { path, size } = chat;
  const asked = askedOf(url);
  const entries = await newestEntries<SessionEntry>(chat, bytes);
  const { messages } = buildSessionContext(entries, undefined, undefined, { transcript: true });
  const { text: shown } = renderTranscriptMessages(messages, {
    ...asked,
    window: undefined,
    title: `# The newest part of chat ${url.rawHost}`,
  });
  const heading = /^.*/.exec(shown)?.[0] ?? "";
  const since = entries[0]?.timestamp.slice(0, 16).replace("T", " ");
  const note = `The chat's file is too long to be read whole (${(size / 1e9).toFixed(1)} GB): this is what was said since ${since} UTC, and its turns are counted from there. What was said before that is found by a search in the file: ${path}`;
  return resource(url, path, `${heading}\n\n${note}${shown.slice(heading.length)}`);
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
