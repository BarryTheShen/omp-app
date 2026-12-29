/**
 * A chat's side questions (`/btw`), for every harness but omp, which keeps its own: each is answered from what the chat
 * holds, beside it and also while it works, and neither the question nor its answer gets into the chat. One is answered at
 * a time, and may go on from an earlier one. They lie in a file beside the chat's, and go with it.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BtwHistoryRecord, BtwHistoryTurn } from "@omp-app/contracts/chat";
import { withoutWait } from "@omp-app/contracts/chat-host";
import type { ChatFile } from "./chat-file";
import type { ChatFrame, ChatMethods } from "./frame";
import type { Secrets } from "./secrets";

/** A question beside the chat, as the harness gets it. */
export interface SideQuestion {
  /** What the chat's model is to be given after all that the chat holds. */
  readonly text: string;
  /** What it was given so before, in the same topic, and answered. */
  readonly before: readonly { readonly text: string; readonly answer: string }[];
  /** Fires as the person takes the question back. */
  readonly signal: AbortSignal;
  /** Hears the answer piece by piece. */
  readonly onText: (piece: string) => void;
}

/** Has the chat's model answer; the whole answer. */
export type AnswerBeside = (asked: SideQuestion) => Promise<string>;

interface SideChat {
  /** Its file; another's once the chat began anew. */
  readonly file: () => ChatFile;
  readonly frame: Pick<ChatFrame, "emit" | "during">;
  readonly hidden: Secrets["hidden"];
}

/** The question that is being answered: its topic, with the answer so far. */
interface Running {
  topic: BtwHistoryRecord;
  readonly stop: AbortController;
}

const KEPT = "side-questions.json";

const given = (question: string): string => `<side-question>
The user asks this beside the chat, whatever you are doing there. Answer it from what stands above, briefly and directly. Neither it nor your answer is part of the chat: call no tool, begin nothing, and ask nothing back. A call above without a result is still running.

${question}
</side-question>`;

export class SideQuestions {
  readonly #chat: SideChat;
  readonly #answer: AnswerBeside;
  /** Those of the chat with the file `#of`. */
  #topics: readonly BtwHistoryRecord[] = [];
  #of: ChatFile | undefined;
  #running: Running | undefined;

  constructor(chat: SideChat, answer: AnswerBeside) {
    this.#chat = chat;
    this.#answer = answer;
  }

  readonly methods: Pick<ChatMethods, "btw" | "btw_cancel" | "get_btw_history"> = {
    btw: async ({ question, recordId }) => {
      if (this.#running !== undefined)
        throw new Error("Another side question is still being answered. Cancel it first.");
      const now = Date.now();
      const turn: BtwHistoryTurn = {
        question: question.trim(),
        answer: "",
        status: "running",
        createdAt: now,
        updatedAt: now,
      };
      const running: Running = { topic: this.#with(turn, recordId), stop: new AbortController() };
      this.#running = running;
      this.#keep(running.topic);
      void this.#chat.frame.during(this.#run(running));
      return { record: running.topic };
    },
    btw_cancel: async ({ recordId }) => ({ cancelled: this.cancel(recordId) }),
    get_btw_history: async () => ({
      records: this.#all().toSorted((one, other) => other.createdAt - one.createdAt),
    }),
  };

  /** Ends the question that is being answered, or only one of this topic; false where none is. */
  cancel(topic?: string): boolean {
    const running = this.#running;
    if (running === undefined || (topic !== undefined && running.topic.id !== topic)) return false;
    this.#end(running, { status: "cancelled" });
    running.stop.abort();
    return true;
  }

  /** The question as a topic of its own, or at the end of an earlier one. */
  #with(turn: BtwHistoryTurn, topic: string | undefined): BtwHistoryRecord {
    if (topic === undefined)
      return { ...turn, id: crypto.randomUUID(), leafId: this.#chat.file().leafId };
    const earlier = this.#all().find(({ id }) => id === topic);
    if (earlier === undefined) throw new Error("This side question is not there any more.");
    return { ...earlier, followUps: [...(earlier.followUps ?? []), turn] };
  }

  async #run(running: Running): Promise<void> {
    // The request is answered first: that names the topic whose pieces come now.
    await new Promise(setImmediate);
    const { topic, stop } = running;
    const [asked, ...before] = [topic, ...(topic.followUps ?? [])].toReversed();
    if (asked === undefined || this.#running !== running) return;
    try {
      const answer = await this.#answer({
        text: given(asked.question),
        before: before
          .toReversed()
          .filter(({ status }) => status === "complete")
          .map(({ question, answer }) => ({ text: given(question), answer })),
        signal: stop.signal,
        onText: (piece) => {
          if (this.#running !== running) return;
          const { answer } = lastOf(running.topic);
          running.topic = changed(running.topic, { answer: answer + piece, updatedAt: Date.now() });
          this.#chat.frame.emit({ type: "btw_delta", recordId: topic.id, delta: piece });
        },
      });
      this.#end(running, { answer, status: "complete" });
    } catch (error) {
      this.#end(running, { status: "error", error: withoutWait((error as Error).message) });
    }
  }

  /** What comes after its end is not heard any more. */
  #end(running: Running, how: Partial<BtwHistoryTurn>): void {
    if (this.#running !== running) return;
    this.#running = undefined;
    this.#keep(changed(running.topic, { ...how, updatedAt: Date.now() }));
  }

  #all(): readonly BtwHistoryRecord[] {
    const file = this.#chat.file();
    if (file !== this.#of) {
      this.#of = file;
      this.#topics = read(join(file.helpers, KEPT));
    }
    const now = this.#running?.topic;
    return this.#topics.map((topic) => (topic.id === now?.id ? this.#chat.hidden(now) : topic));
  }

  #keep(said: BtwHistoryRecord): void {
    const topic = this.#chat.hidden(said);
    const others = this.#all().filter(({ id }) => id !== topic.id);
    this.#topics = [...others, topic];
    this.#chat.frame.emit({ type: "btw_record", record: topic });
    const file = this.#chat.file();
    // A chat in which nothing was said has no file, and leaves nothing.
    if (file.messageCount === 0) return;
    try {
      mkdirSync(file.helpers, { recursive: true, mode: 0o700 });
      const path = join(file.helpers, KEPT);
      writeFileSync(`${path}.tmp`, JSON.stringify(this.#topics), { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    } catch (error) {
      this.#chat.frame.emit({
        type: "notice",
        level: "error",
        message: `The side question could not be saved: ${(error as Error).message}`,
      });
    }
  }
}

const lastOf = (topic: BtwHistoryRecord): BtwHistoryTurn => topic.followUps?.at(-1) ?? topic;

/** The topic with its last question changed. */
function changed(topic: BtwHistoryRecord, now: Partial<BtwHistoryTurn>): BtwHistoryRecord {
  const { followUps = [] } = topic;
  const last = followUps.at(-1);
  if (last === undefined) return { ...topic, ...now };
  return { ...topic, followUps: [...followUps.slice(0, -1), { ...last, ...now }] };
}

/** What was kept; a question whose answer was cut off as the chat's program ended says so. */
function read(path: string): readonly BtwHistoryRecord[] {
  let kept: readonly BtwHistoryRecord[];
  try {
    kept = JSON.parse(readFileSync(path, "utf8")) as readonly BtwHistoryRecord[];
  } catch {
    return [];
  }
  return kept.map((topic) =>
    lastOf(topic).status === "running" ? changed(topic, { status: "interrupted" }) : topic,
  );
}
