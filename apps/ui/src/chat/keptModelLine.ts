/**
 * The box's model line (model, role, thinking level) as each chat last showed it whole, kept in this browser: a chat
 * opened again shows it from its first frame, and it changes only when the chat's state says something else. Before,
 * it came in steps as the state arrived (the model, then the level beside it), and the box changed under the reader's
 * eyes (Dec 21).
 */
import type { ChatModel } from "./store";

export interface ModelLine {
  readonly model: ChatModel;
  readonly role: string | null;
  /** Null on a program that has none. */
  readonly thinkingLevel: string | null;
}

const KEY = "omp-app:model-lines";
/** The most chats whose line is kept: the oldest goes first. */
const KEPT = 300;
/** A new chat's line (it has no thread id yet): the one a new chat on the same program showed last. */
const NEW = "*new";
const keyOf = (threadId: string | null, harness: string | undefined): string =>
  threadId ?? (harness === undefined ? NEW : `${NEW}:${harness}`);

function all(): Record<string, ModelLine> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return kept !== null && typeof kept === "object" ? (kept as Record<string, ModelLine>) : {};
  } catch {
    return {};
  }
}

/**
 * The line `threadId` last showed whole, for one begun here (`isNew`) else the one the last new chat on the program
 * `harness` began with; null for a chat this browser has not shown.
 */
export function keptModelLine(
  threadId: string | null,
  isNew: boolean,
  harness?: string,
): ModelLine | null {
  const kept = all();
  const own = threadId === null ? undefined : kept[threadId];
  return own ?? (isNew ? kept[keyOf(null, harness)] : null) ?? null;
}

/** Keeps `line` as `threadId`'s (null: a new chat, on the program `harness`), unless it is the one kept already. */
export function keepModelLine(threadId: string | null, line: ModelLine, harness?: string): void {
  const key = keyOf(threadId, harness);
  const { [key]: before, ...others } = all();
  if (
    before !== undefined &&
    before.model.provider === line.model.provider &&
    before.model.id === line.model.id &&
    before.model.name === line.model.name &&
    before.role === line.role &&
    before.thinkingLevel === line.thinkingLevel
  )
    return;
  const names = Object.keys(others);
  const kept = Object.fromEntries(
    names.slice(Math.max(0, names.length - (KEPT - 1))).map((name) => [name, others[name]]),
  );
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...kept, [key]: line }));
  } catch {
    // Storage full or off: the line comes in steps again, as before.
  }
}
