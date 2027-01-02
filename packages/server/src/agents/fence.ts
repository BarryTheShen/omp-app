import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Agent, AgentId, AppFailure, type ThreadId } from "@omp-app/contracts";
import type { ChatHostHello } from "@omp-app/contracts/chat-host";
import { generatedFileName } from "../modules/A1/sessions/continuation";
import { sessionBucketName } from "../modules/A1/sessions/paths";
import type { FencedChat } from "../modules/A1/sessions/types";
import type { ChatBook } from "./chat-book";
import type { AgentStore } from "./store";

const refused = (message: string): AppFailure =>
  new AppFailure({ code: "conflict", message, retryable: false });
const anotherChat = ({ name }: Agent): AppFailure =>
  refused(`The chat of ${name} belongs to a different chat, so it was not opened.`);

/** The path with the links in it followed as far as it is there: what comes after is made later, as plain folders. */
function linksFollowed(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const above = dirname(path);
    return above === path ? path : join(linksFollowed(above), basename(path));
  }
}

/**
 * What the server believes of the agents' chats. Their files lie in omp's folder of chats like every other, but an agent's
 * own programs can write them, and speak for its chat's host: a chat's folder, its id and its file count only as far as the
 * server knows them itself, so that no such file is opened as a chat outside the agent's wall.
 */
export class AgentsFence {
  readonly #store: AgentStore;
  readonly #book: ChatBook;
  readonly #sessionsRoot: string;
  /** The folder of an agent's chats by its name: what stands before and after the agent's id. */
  readonly #before: string;
  readonly #after: string;

  constructor(options: {
    readonly store: AgentStore;
    readonly book: ChatBook;
    readonly home: string;
    readonly sessionsRoot: string;
  }) {
    this.#store = options.store;
    this.#book = options.book;
    this.#sessionsRoot = options.sessionsRoot;
    const any = "any-agent";
    const name = sessionBucketName(join(linksFollowed(options.store.folder), any, "home"), {
      home: options.home,
    });
    const at = name.lastIndexOf(any);
    this.#before = name.slice(0, at);
    this.#after = name.slice(at + any.length);
  }

  /** The agent whose chats lie in this folder of omp's; null: no agent's. */
  #agentIn(bucket: string): AgentId | null {
    if (!bucket.startsWith(this.#before) || !bucket.endsWith(this.#after)) return null;
    const id = AgentId.safeParse(bucket.slice(this.#before.length, -this.#after.length));
    return id.success ? id.data : null;
  }

  /** omp's folder of this agent's chats. */
  chatsOf(agent: AgentId): string {
    return join(this.#sessionsRoot, `${this.#before}${agent}${this.#after}`);
  }

  /**
   * What the lists of chats go by for a file: its folder of omp's, and the chat its name says. Undefined: no agent's. Null:
   * a file there that is no chat the server started, whatever it says.
   */
  chat(bucket: string, chat: string | undefined): FencedChat | null | undefined {
    const agent = this.#agentIn(bucket);
    if (agent === null) return undefined;
    if (chat === undefined || this.#book.agentOf(chat) !== agent) return null;
    return {
      id: chat,
      folder: this.#store.homeOf(agent),
      blobsDir: join(this.#store.ompOf(agent), "blobs"),
    };
  }

  /** Whether a file is this chat's by its place and its name, among the chats of this agent. */
  #inPlace(agent: Agent, chat: string, sessionFile: string): boolean {
    return (
      dirname(dirname(sessionFile)) === this.#sessionsRoot &&
      this.#agentIn(basename(dirname(sessionFile))) === agent.id &&
      generatedFileName(sessionFile)?.id === chat
    );
  }

  /** Whether a chat's host in this folder may say it is this chat, in this file; `known`: whether another chat has its id. */
  async admit(
    folder: string,
    { threadId, sessionFile }: { readonly threadId: ThreadId; readonly sessionFile: string },
    known: (threadId: ThreadId) => Promise<boolean>,
  ): Promise<void> {
    const agent = this.#store.ofFolder(folder);
    if (agent === undefined) return;
    const before = this.#book.agentOf(threadId);
    if (
      !this.#inPlace(agent, threadId, sessionFile) ||
      (before === undefined ? await known(threadId) : before !== agent.id)
    )
      throw anotherChat(agent);
    this.#book.add(threadId, agent.id);
  }

  /** A host found running, as a server starts: refuses one in an agent's folder that is no chat of that agent's. */
  found({ cwd, id, file }: ChatHostHello["session"]): void {
    const agent = this.#store.ofFolder(cwd);
    if (agent === undefined) return;
    if (this.#book.agentOf(id) !== agent.id || file === null || !this.#inPlace(agent, id, file))
      throw anotherChat(agent);
  }

  /**
   * The agent a chat in this folder belongs to, as it starts; refuses one that would run outside its agent's wall.
   * `harness`: whose program runs it, when that is not omp: only omp's is made to stand behind the wall.
   */
  starting(folder: string, sessionFile: string | undefined, harness?: string): Agent | undefined {
    const agent = this.#store.ofFolder(folder);
    const writer = sessionFile === undefined ? null : this.#agentIn(basename(dirname(sessionFile)));
    if (agent === undefined && this.#store.holds(folder))
      throw refused(
        "The agent of this chat was deleted. You can read the chat, but it cannot continue.",
      );
    if (agent !== undefined && harness !== undefined)
      throw refused(`${agent.name} works with omp only: start this chat in a folder of yours.`);
    if (writer !== null && writer !== agent?.id)
      throw refused("This chat belongs to an agent and can continue only in that agent's folder.");
    return agent;
  }
}
