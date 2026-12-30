/**
 * Writes what pi adds to its session into the chat's file. pi's session is a list in memory (`entries.ts` makes it from the
 * file); after each thing pi tells, what stands there anew is written here.
 *
 * What a person said, the replies and the tools' results are in the file already: the turns write them as they are told
 * (`chat-program/turns.ts`). Here is kept which of pi's entries those are, since entries name one another.
 */
import type {
  AgentSessionEvent,
  SessionEntry,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { ChatFile } from "../../chat-program/chat-file";
import { forFile, type PiEntry } from "./entries";

/** The kind of the message that only makes pi's session run once more (`session.ts`): no word of it is the chat's. */
export const AGAIN = "omp-app.again";

type PiNotice = Extract<
  Extract<AgentSessionEvent, { type: "message_start" }>["message"],
  { role: "custom" }
>;

export class Journal {
  readonly #file: ChatFile;
  readonly #session: SessionManager;
  /** Each of pi's entries seen so far, by the id it has in the file; null: it is not in the file. */
  readonly #ids = new Map<string, string | null>();
  /** What the turns have written, by the message as pi has it. */
  readonly #written = new WeakMap<object, string>();
  /** The notices told whose entries are not written yet. */
  #told: PiNotice[] = [];
  /** The last one written that stands further up than the file's end. */
  #placed: string | undefined;

  /** `session` holds what the file has (`forPi`) and what pi has added since. */
  constructor(file: ChatFile, session: SessionManager, given: Iterable<string>) {
    this.#file = file;
    this.#session = session;
    for (const id of given) this.#ids.set(id, id);
  }

  /** The turns have written `message` of pi's as this entry; the last one, where none is named. */
  wrote(message: object, id = this.#file.leafId): void {
    if (id !== null) this.#written.set(message, id);
  }

  /**
   * pi tells of `notice`. Its entry gets the time told: the page knows a notice by it, and showed one again below the
   * chat's end when the chat was opened anew.
   */
  told(notice: PiNotice): void {
    this.#told.push(notice);
  }

  /** The time a notice was told, for its entry; nothing for any other entry. */
  #timeOf(entry: SessionEntry): { readonly timestamp?: string } {
    if (entry.type !== "custom_message") return {};
    const notice = this.#told.find(
      ({ customType, content, details }) =>
        customType === entry.customType && content === entry.content && details === entry.details,
    );
    if (notice === undefined) return {};
    this.#told = this.#told.filter((each) => each !== notice);
    return { timestamp: new Date(notice.timestamp).toISOString() };
  }

  /** Whether pi's session has this entry of the file. */
  has(id: string): boolean {
    for (const ours of this.#ids.values()) if (ours === id) return true;
    return false;
  }

  /** Writes what is new. */
  keep(): void {
    const added: SessionEntry[] = [];
    let id = this.#session.getLeafId();
    while (id !== null && !this.#ids.has(id)) {
      const entry = this.#session.getEntry(id);
      if (entry === undefined) break;
      added.push(entry);
      id = entry.parentId;
    }
    for (const entry of added.reverse()) this.#ids.set(entry.id, this.#keepOne(entry));
  }

  #keepOne(entry: SessionEntry): string | null {
    if (entry.type === "message") {
      const written = this.#written.get(entry.message);
      if (written !== undefined) return written;
    }
    const said = this.#named(entry);
    if (said === null) return null;
    const follows = this.#before(entry);
    const time = this.#timeOf(entry);
    const { leafId } = this.#file;
    // What follows one that stands further up does so too.
    if (follows === leafId && leafId !== this.#placed)
      return this.#file.append({ ...forFile(said), ...time });
    this.#placed = this.#file.append({ ...forFile(said, follows), ...time });
    return this.#placed;
  }

  /** The entry in the file that `entry` comes after. */
  #before(entry: SessionEntry): string | null {
    for (let id = entry.parentId; id !== null; id = this.#session.getEntry(id)?.parentId ?? null) {
      const ours = this.#ids.get(id);
      if (typeof ours === "string") return ours;
    }
    return null;
  }

  /** An entry of pi's with the file's ids in it; null for one that is not to stand there. */
  #named({
    id: _id,
    parentId: _parentId,
    timestamp: _timestamp,
    ...entry
  }: SessionEntry): PiEntry | null {
    const said = entry as PiEntry;
    switch (said.type) {
      case "session_info":
        return null;
      case "custom_message":
        return said.customType === AGAIN ? null : said;
      case "compaction":
        return { ...said, firstKeptEntryId: this.#firstKept(said.firstKeptEntryId) };
      case "branch_summary":
        return { ...said, fromId: this.#ids.get(said.fromId) ?? "root" };
      case "context_edit":
      case "label": {
        const targetId = this.#ids.get(said.targetId);
        return typeof targetId === "string" ? { ...said, targetId } : null;
      }
      default:
        return said;
    }
  }

  /** The first entry a summary leaves standing; where that one is not in the file, the next that is. */
  #firstKept(id: string): string {
    const branch = this.#session.getBranch();
    for (const entry of branch.slice(branch.findIndex((each) => each.id === id))) {
      const ours = this.#ids.get(entry.id);
      if (typeof ours === "string") return ours;
    }
    return id;
  }
}
