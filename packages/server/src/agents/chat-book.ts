import { appendFile, readFile } from "node:fs/promises";
import { AgentId, ThreadId } from "@omp-app/contracts";

/**
 * Which chat is which agent's, in a file no agent reaches: the chats' own files lie where their agents' programs write, so
 * what stands in them proves nothing. A chat stays in it for good; its file outlives its job, and its agent.
 */
export class ChatBook {
  readonly #agents = new Map<string, AgentId>();
  readonly #file: string;
  readonly #onProblem: (problem: string) => void;
  #writing: Promise<void> = Promise.resolve();

  private constructor(file: string, onProblem: (problem: string) => void) {
    this.#file = file;
    this.#onProblem = onProblem;
  }

  static async open(file: string, onProblem: (problem: string) => void): Promise<ChatBook> {
    const book = new ChatBook(file, onProblem);
    const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") onProblem(error.message);
      return "";
    });
    for (const line of text.split("\n")) {
      const [chat, agent] = line.split(" ");
      const id = AgentId.safeParse(agent);
      if (ThreadId.safeParse(chat).success && id.success) book.#agents.set(chat as string, id.data);
    }
    return book;
  }

  agentOf(chat: string): AgentId | undefined {
    return this.#agents.get(chat);
  }

  add(chat: ThreadId, agent: AgentId): void {
    if (this.#agents.has(chat)) return;
    this.#agents.set(chat, agent);
    // The line's end first: one cut short by a power cut does not take the next with it.
    this.#writing = this.#writing
      .then(() => appendFile(this.#file, `\n${chat} ${agent}`, { mode: 0o600 }))
      .catch((error: Error) => this.#onProblem(error.message));
  }

  /** The last write's end (tests). */
  written(): Promise<void> {
    return this.#writing;
  }
}
