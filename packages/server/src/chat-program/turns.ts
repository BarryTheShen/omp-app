/**
 * What is said to a chat, taken in turn, for every harness but omp, which keeps a queue and ends of its own:
 *
 * - A message begins a run. One that comes while a run goes on waits: for the run's next step (steering) or for its end
 *   (follow-up). One that comes while the chat is paused and at rest waits until it goes on. What waits stands in the
 *   chat's state, with its pictures, and can be taken back.
 * - A run shows the messages it answers and has the harness do the rest (`answer`). It ends once, with `agent_end`; then
 *   each prompt it took gets its one `prompt_result`, and once nothing runs or waits any more, `session_settled` is told.
 * - A pause holds a run before its next step, and whatever else the harness asks for beside (`hold`).
 * - A harness may begin a run of its own (`begin`), do what no run may go beside (`alone`), and have jobs that go on beside
 *   the runs (`works`), which leave the chat unsettled. What it does alone without having been asked is told to nobody and
 *   ends for whatever else is to be done.
 * - `/retry` alone asks for the last request again: what the apps send for a press on Retry, and the server once a limit
 *   is over. It never reaches a model.
 * - A chat goes back to an earlier message (`navigate_tree`), and what is said next follows that one.
 */
import type {
  AssistantMessage,
  ChatMessage,
  SessionEvent,
  SessionStats,
  UserMessage,
} from "@omp-app/contracts/chat";
import type {
  ChatHostMethod,
  ChatHostState,
  NavigateTreeResult,
  PromptResultEvent,
  QueuedMessage,
  QueueName,
} from "@omp-app/contracts/chat-host";
import type { ChatFile } from "./chat-file";
import { SessionEventStream } from "./events";
import { forModel } from "./for-model";
import type { ChatFrame, ChatMethods } from "./frame";
import { HostMethodError } from "./method-error";
import type { Secrets } from "./secrets";

/** What a chat answers through its turns; its program adds the models and what more it has. */
export const TURNS_METHODS = [
  "prompt",
  "abort",
  "abort_and_restore_queue",
  "remove_queued_message",
  "pause",
  "resume",
  "get_state",
  "set_event_options",
  "new_session",
  "navigate_tree",
  "set_session_name",
  "get_session_stats",
  "hand_back",
  "replay_live",
  "live_events",
] as const satisfies readonly ChatHostMethod[];

/** The end of a run and the messages that wait are told here, not by the harness. */
export type RunEvent = Exclude<
  SessionEvent,
  { type: "agent_start" | "agent_end" | "queue_update" }
>;

/** One run, as the harness gets it. */
export interface Run {
  /** What is asked, as a model is to have it (`forModel`); for another try, what the last request asked. */
  readonly messages: readonly QueuedMessage[];
  /** The last request again: the chat has these messages already. */
  readonly again: boolean;
  /**
   * What the model is to be given with the messages and nobody said: what is remembered from earlier chats. The harness
   * keeps it in the chat's file as an entry of its own, so that a chat that goes on has it at the same place.
   */
  readonly background: string | null;
  /** Fires as the person stops the run. */
  readonly signal: AbortSignal;
  /** Tells the chat what the run does. A message that ends stands in the chat's file from then on. */
  readonly emit: (event: RunEvent) => void;
  /**
   * To be asked before each step of the run, a request to the model or a tool: holds the run while the chat is paused, and
   * gives what was said to it since, which the chat shows by then; before a tool nothing, as a message between a tool's call
   * and its result is no history a model takes. Fails once the run is stopped.
   */
  readonly step: () => Promise<readonly QueuedMessage[]>;
}

export interface TurnsOptions {
  readonly frame: ChatFrame;
  readonly file: ChatFile;
  /** The file of the chat that takes this one's place (`new_session`). */
  readonly another: () => ChatFile;
  /**
   * Does one run: tells its replies and tools, and returns once the harness is done. A stop or a failure may end it with an
   * error at any point; the reply under way is then ended here.
   */
  readonly answer: (run: Run) => Promise<void>;
  /** What the chat's state says of the harness. */
  readonly state: () => HarnessState;
  /** Whether jobs of the harness's go on beside the runs. The chat rests once they have ended too (`settle`). */
  readonly works?: () => boolean;
  /** Tells a server that takes the chat over what more of the harness's is live. */
  readonly replay?: () => void;
  /** The chat went back: the harness goes on from what its file says now. Left out: it reads the file for each run. */
  readonly wentBack?: () => Promise<void>;
  /** What is said is known to a run once they are, and without their values. Left out: the chat has none. */
  readonly secrets?: Pick<Secrets, "known" | "hidden">;
  /** Finds a run's `background`, before it is answered; fails once the run is stopped. */
  readonly background?: (
    messages: readonly QueuedMessage[],
    signal: AbortSignal,
  ) => Promise<string | null>;
  /** A run is over, with these messages. */
  readonly answered?: (messages: readonly ChatMessage[]) => void;
}

type HarnessState = Pick<ChatHostState, "model" | "thinkingLevel" | "contextUsage"> &
  Partial<Pick<ChatHostState, "isCompacting" | "autoCompactionEnabled" | "todoPhases">>;

/** What does a run. */
type Work = TurnsOptions["answer"];

/** A message for the chat. */
interface Said extends QueuedMessage {
  readonly queue: QueueName;
  /** The request it came with, which is owed a result. */
  readonly request: string;
}

interface OpenRun {
  readonly stop: AbortController;
  /** The prompts it took, by their requests. */
  readonly requests: string[];
  /** Its messages so far. */
  readonly messages: ChatMessage[];
  /** The reply under way. */
  reply?: AssistantMessage;
  readonly ended: { readonly promise: Promise<void>; readonly resolve: () => void };
}

/** What a run begins with. */
interface Beginning {
  readonly messages: readonly Said[];
  readonly again?: boolean;
  /** Left out: the harness answers the messages. */
  readonly work?: Work;
}

type Outcome = Pick<PromptResultEvent, "status" | "error">;

const RETRY = "/retry";
/** Why a reply ends that its program took with it. */
const ENDED = "The chat's program ended";

export class Turns {
  readonly #options: TurnsOptions;
  readonly #events: SessionEventStream;
  #file: ChatFile;
  #waiting: readonly Said[] = [];
  /** The harness's own runs that are still to begin. */
  #own: readonly Work[] = [];
  #run: OpenRun | undefined;
  /** The chat's program ends. */
  #ends = false;
  /** What the harness does alone. */
  #alone: (Pick<OpenRun, "stop" | "ended"> & { readonly unasked: boolean }) | undefined;
  /** Runs follow one another: the last one may still be telling its results. */
  #working = false;
  /** Prompts whose end is still to be told. */
  #ended: { readonly requestId: string; readonly outcome: Outcome }[] = [];
  /** Something ran since `session_settled` was told. */
  #unsettled = false;
  #pausedAt: number | null = null;
  /** What the pause holds, by what lets it go. */
  #held: (() => void)[] = [];

  constructor(options: TurnsOptions) {
    this.#options = options;
    this.#file = options.file;
    this.#events = new SessionEventStream(options.frame.emit);
  }

  get file(): ChatFile {
    return this.#file;
  }

  /** Nothing runs, and nothing waits to. */
  get settled(): boolean {
    return (
      this.#run === undefined &&
      this.#alone === undefined &&
      this.#waiting.length === 0 &&
      this.#own.length === 0 &&
      !this.#works
    );
  }

  get #works(): boolean {
    return this.#options.works?.() === true;
  }

  /** What is done alone is what nobody asked for: it ends for anything else. */
  get #givesWay(): boolean {
    return this.#alone?.unasked === true;
  }

  /** The chat's program may end and be started again without a loss: a pause would be forgotten, a command cut off. */
  get idle(): boolean {
    return this.settled && this.#pausedAt === null && !this.#options.frame.answering;
  }

  /** The chat ends: stops what runs. */
  async close(): Promise<void> {
    this.#ends = true;
    this.#waiting = [];
    this.#own = [];
    await this.#stop();
  }

  /** Waits while the chat is paused, whether a run is under way or not; fails once `signal` fires. */
  readonly hold = async (signal?: AbortSignal): Promise<void> => {
    signal?.throwIfAborted();
    while (this.#pausedAt !== null) {
      const { promise, resolve } = Promise.withResolvers<void>();
      this.#held.push(resolve);
      signal?.addEventListener("abort", () => resolve(), { once: true });
      await promise;
      signal?.throwIfAborted();
    }
  };

  /** Has a run begin that nobody's message asked for, once nothing else runs and the chat is not paused. */
  readonly begin = (work: Work): void => {
    this.#own = [...this.#own, work];
    if (this.#givesWay) void this.#stop();
    if (!this.#working) this.#goOn();
  };

  /** To be called as a job of the harness's has ended: it may have been the last of what kept the chat from its rest. */
  readonly settle = (): void => {
    if (!this.#working) this.#tellSettled();
  };

  /**
   * Does what no run may go beside: what is said meanwhile waits until it is done, and a stop ends it. Refused while
   * something runs. `unasked`: nobody asked for it. Then it ends as soon as something is said or asked, and nobody is told
   * that the chat is at rest again, which would ring the person's phone.
   */
  readonly alone = async <Done>(
    work: (signal: AbortSignal) => Promise<Done>,
    { unasked = false }: { readonly unasked?: boolean } = {},
  ): Promise<Done> => {
    if (this.#givesWay) await this.#stop();
    if (this.#working) throw new HostMethodError("session_busy", "The chat is at work.");
    const { promise, resolve } = Promise.withResolvers<void>();
    const stop = new AbortController();
    this.#working = true;
    if (!unasked) this.#unsettled = true;
    this.#alone = { stop, ended: { promise, resolve }, unasked };
    try {
      return await work(stop.signal);
    } finally {
      this.#working = false;
      this.#alone = undefined;
      resolve();
      this.#goOn();
      this.#tellSettled();
    }
  };

  /** Names the chat; `by`: as in its file (`ChatFile.rename`). */
  name(name: string, by: "user" | "auto"): void {
    this.#file.rename(name, by);
    const { id: sessionId, title } = this.#file;
    this.#options.frame.emit({ type: "session_info_update", sessionId, title });
  }

  readonly methods: Required<Pick<ChatMethods, (typeof TURNS_METHODS)[number]>> = {
    prompt: async ({ text, images, streamingBehavior }, { id, answer }) => {
      const begins = (): void => answer({ resultFollows: true });
      if (text.trim() === RETRY && !images?.length) {
        if (this.#givesWay) await this.#stop();
        return { resultFollows: this.#retry(id, begins) };
      }
      if (isEmpty({ text, images })) return { resultFollows: false };
      if (this.#run !== undefined && streamingBehavior === undefined)
        throw new HostMethodError("agent_busy", "The chat is at work.");
      const queue = streamingBehavior === "followUp" ? "followUp" : "steering";
      this.#take({ ...queued({ text, images }), queue, request: id }, begins);
      return { resultFollows: true };
    },
    abort: async () => {
      await this.#stop();
      return {};
    },
    abort_and_restore_queue: async () => {
      // Before the stop, or the first of them would begin the next run.
      const waited = this.#waiting;
      this.#takeBack(waited);
      await this.#stop();
      const of = (name: QueueName) => waited.filter(({ queue }) => queue === name).map(queued);
      return { steering: of("steering"), followUp: of("followUp") };
    },
    remove_queued_message: async ({ message, queue }) => {
      // By its words as they are shown.
      const words = this.#hidden(message);
      const found = this.#waiting.find(
        (each) => this.#hidden(each.text) === words && each.queue === queue,
      );
      if (found === undefined) return { removed: false };
      this.#takeBack([found]);
      return { removed: true, ...queued(found) };
    },
    pause: async () => {
      if (this.#givesWay) void this.#stop();
      this.#setPaused(this.#pausedAt ?? Date.now());
      return { pausedAt: this.#pausedAt };
    },
    resume: async () => {
      this.#setPaused(null);
      this.#letGo();
      if (!this.#working) this.#goOn();
      return { pausedAt: null };
    },
    get_state: async () => this.#state(),
    set_event_options: async (options) => this.#events.setOptions(options),
    new_session: async (_params, { sequence }) => {
      this.#takeBack(this.#waiting);
      this.#own = [];
      await this.#stop();
      this.#file = this.#options.another();
      this.#options.frame.sessionChanged(sequence);
      return { cancelled: false };
    },
    navigate_tree: ({ entryId }) => this.alone(() => this.#goBack(entryId)),
    get_session_stats: async () => {
      const { contextUsage } = this.#options.state();
      return {
        sessionFile: this.#file.path,
        ...spentIn(this.#file.messages),
        ...(contextUsage === undefined ? {} : { contextUsage }),
      };
    },
    set_session_name: async ({ name }) => {
      if (name.trim() === "") throw new Error("A chat's name cannot be empty.");
      this.name(name.trim(), "user");
      return {};
    },
    hand_back: async () => this.#options.frame.handBack(() => this.idle),
    replay_live: async () => {
      const { emit, requests } = this.#options.frame;
      if (this.#run !== undefined) emit({ type: "agent_start" });
      if (this.#pausedAt !== null) emit({ type: "pause_changed", pausedAt: this.#pausedAt });
      for (const event of this.#events.live()) emit(event);
      this.#options.replay?.();
      requests.resend();
      return {};
    },
    live_events: async () => ({ events: this.#hidden(this.#events.live()) }),
  };

  #state(): ChatHostState {
    const file = this.#file;
    return {
      isCompacting: false,
      autoCompactionEnabled: false,
      todoPhases: [],
      ...this.#options.state(),
      isStreaming: this.#run !== undefined,
      steeringMode: "all",
      followUpMode: "one-at-a-time",
      interruptMode: "immediate",
      sessionId: file.id,
      sessionFile: file.path,
      ...(file.title === "" ? {} : { sessionName: file.title }),
      messageCount: file.messageCount,
      queuedMessageCount: this.#waiting.length,
      hasPendingAsyncWork: this.#works,
      isSettled: this.settled,
      queuedMessages: this.#queue(),
      fastModeEnabled: false,
      fastModeActive: false,
      tokensPerSecond: null,
      slowModeSupported: false,
      slowModeEnabled: false,
      goal: null,
      ...(this.#pausedAt === null ? {} : { pausedAt: this.#pausedAt }),
      leafId: file.leafId,
      leafAtEnd: true,
    };
  }

  #queue(): ChatHostState["queuedMessages"] {
    const of = <Each>(name: QueueName, read: (message: Said) => Each): Each[] =>
      this.#waiting.filter(({ queue }) => queue === name).map(read);
    const text = (message: Said): string => this.#hidden(message.text);
    const pictures = ({ images }: Said) => images ?? [];
    return {
      steering: of("steering", text),
      followUp: of("followUp", text),
      liveSteered: 0,
      ...(this.#waiting.some(({ images }) => images !== undefined)
        ? { images: { steering: of("steering", pictures), followUp: of("followUp", pictures) } }
        : {}),
    };
  }

  /** What waits from now on. */
  #wait(messages: readonly Said[]): void {
    this.#waiting = messages;
    this.#events.forward({ type: "queue_update", ...this.#queue() });
  }

  /** Takes messages out of what waits; their prompts end as stopped. */
  #takeBack(messages: readonly Said[]): void {
    if (messages.length === 0) return;
    this.#wait(this.#waiting.filter((each) => !messages.includes(each)));
    void this.#tellResults(requestsOf(messages), { status: "aborted" });
  }

  #take(message: Said, begins: () => void): void {
    if (this.#givesWay) void this.#stop();
    if (this.#working || this.#pausedAt !== null) {
      this.#file.make();
      this.#wait([...this.#waiting, message]);
      return;
    }
    begins();
    void this.#work({ messages: [message] });
  }

  /** Goes back in the chat (`ChatFile.rewind`), which keeps the model and the level it is set to. */
  async #goBack(entryId: string): Promise<NavigateTreeResult> {
    const { model, thinkingLevel } = this.#options.state();
    const file = this.#file;
    const said = file.rewind(entryId);
    const set = file.setTo;
    const name = model && `${model.provider}/${model.id}`;
    if (name !== undefined && name !== set.model)
      file.append({ type: "model_change", model: name });
    if (thinkingLevel !== undefined && thinkingLevel !== set.thinkingLevel)
      file.append({ type: "thinking_level_change", thinkingLevel });
    await this.#options.wentBack?.();
    const { leafId } = file;
    // It is the file's last entry too, but a window that shows the chat to its end would read nothing anew for that.
    this.#options.frame.emit({ type: "leaf_changed", leafId, atEnd: false });
    if (said === null) return { cancelled: false, leafId };
    const { text, images = [] } = questionOf(said);
    return { cancelled: false, leafId, editorText: text, editorImages: images };
  }

  /** Another try at the last request; false when it was answered, or something runs. */
  #retry(request: string, begins: () => void): boolean {
    const { messages } = this.#file;
    const last = messages.at(-1);
    const end = messages.findLastIndex(({ role }) => role === "user") + 1;
    const start = messages.slice(0, end).findLastIndex(({ role }) => role !== "user") + 1;
    if (this.#working || end === 0 || (last?.role === "assistant" && isWhole(last))) {
      this.#options.frame.emit({ type: "command_output", text: "Nothing to retry." });
      return false;
    }
    const asked = messages
      .slice(start, end)
      .flatMap((message): Said[] =>
        message.role === "user" ? [{ ...questionOf(message), queue: "steering", request }] : [],
      );
    begins();
    void this.#work({ messages: asked, again: true });
    return true;
  }

  /** Another run follows at once (`#next`). */
  get #goesOn(): boolean {
    return this.#pausedAt === null && this.#own.length + this.#waiting.length > 0;
  }

  /**
   * What begins the next run in a chat that is not paused: the harness's own, whose words the next message is to find
   * there; then the first message that waits.
   */
  #next(): Beginning | undefined {
    if (this.#pausedAt !== null) return undefined;
    const [work, ...own] = this.#own;
    if (work !== undefined) {
      this.#own = own;
      return { messages: [], work };
    }
    const next = this.#waiting.find(({ queue }) => queue === "steering") ?? this.#waiting[0];
    if (next === undefined) return undefined;
    this.#wait(this.#waiting.filter((each) => each !== next));
    return { messages: [next] };
  }

  /** Begins what waits, in a chat where nothing runs. */
  #goOn(): void {
    const next = this.#next();
    if (next !== undefined) void this.#work(next);
  }

  /** A run, and those that follow it: until nothing waits any more, or the chat is paused. */
  async #work(first: Beginning): Promise<void> {
    this.#working = true;
    this.#unsettled = true;
    for (let next: Beginning | undefined = first; next !== undefined; next = this.#next())
      await this.#answer(next);
    this.#working = false;
  }

  async #answer({
    messages: said,
    again = false,
    work = this.#options.answer,
  }: Beginning): Promise<void> {
    const run: OpenRun = {
      stop: new AbortController(),
      requests: requestsOf(said),
      messages: [],
      ended: Promise.withResolvers(),
    };
    this.#run = run;
    this.#events.forward({ type: "agent_start" });
    const { secrets, background } = this.#options;
    await secrets?.known;
    const messages = this.#hidden(said);
    if (!again) for (const message of messages) this.#show(run, message);
    let failure: unknown;
    try {
      const found = await background?.(messages, run.stop.signal);
      await work({
        messages: messages.map((message) => this.#given(message)),
        again,
        background: this.#hidden(found ?? null),
        signal: run.stop.signal,
        emit: (event) => this.#tell(run, event),
        step: () => this.#step(run),
      });
    } catch (error) {
      failure = error;
    }
    this.#endReply(run, failure);
    this.#run = undefined;
    this.#events.forward({
      type: "agent_end",
      messages: run.messages,
      isTerminal: !this.#goesOn,
      yielded: true,
    });
    run.ended.resolve();
    this.#options.answered?.(run.messages);
    await this.#tellResults(run.requests, outcomeOf(run.messages));
  }

  async #step(run: OpenRun): Promise<readonly QueuedMessage[]> {
    await this.hold(run.stop.signal);
    const waited = owesResults(run.messages)
      ? []
      : this.#waiting.filter(({ queue }) => queue === "steering");
    if (waited.length === 0) return [];
    this.#wait(this.#waiting.filter((each) => !waited.includes(each)));
    run.requests.push(...requestsOf(waited));
    const sent = this.#hidden(waited);
    for (const message of sent) this.#show(run, message);
    return sent.map((message) => this.#given(message));
  }

  #hidden<Value>(value: Value): Value {
    const { secrets } = this.#options;
    return secrets === undefined ? value : secrets.hidden(value);
  }

  /** What a person said, as the harness gets it. */
  #given(said: QueuedMessage): QueuedMessage {
    return { ...queued(said), text: forModel(said.text, this.#file.path) };
  }

  /** The chat shows what a person said, as the run takes it up. */
  #show(run: OpenRun, { text, images }: Said): void {
    const message: UserMessage = {
      role: "user",
      content: [{ type: "text", text }, ...(images ?? [])],
      attribution: "user",
      timestamp: Date.now(),
    };
    this.#tell(run, { type: "message_start", message });
    this.#tell(run, { type: "message_end", message });
  }

  #tell(run: OpenRun, event: RunEvent): void {
    // A harness that is slow to stop: its run is over for the chat.
    if (this.#run !== run) return;
    if (event.type === "message_start" || event.type === "message_update") {
      if (event.message.role === "assistant") run.reply = event.message;
    } else if (event.type === "message_end") {
      const { message } = event;
      if (message.role === "assistant") {
        delete run.reply;
        // Nobody pressed Stop.
        if (this.#ends && message.stopReason === "aborted") message.errorMessage = ENDED;
      }
      run.messages.push(message);
      // Before it is told: whoever then reads the chat's file finds it there.
      this.#file.append({ type: "message", message });
    }
    this.#events.forward(event);
  }

  /** Ends the reply that a stop or a failure left open; where none was, one says what became of the run. */
  #endReply(run: OpenRun, failure: unknown): void {
    const { reply } = run;
    const stopped = run.stop.signal.aborted;
    if (reply === undefined) {
      if (!stopped && failure === undefined) return;
      const last = run.messages.at(-1);
      if (last?.role === "assistant" && (isBroken(last) || (stopped && isWhole(last)))) return;
    }
    const { model } = this.#options.state();
    const ended: AssistantMessage = {
      ...(reply ?? {
        role: "assistant",
        content: [],
        ...(model === undefined ? {} : { provider: model.provider, model: model.id }),
        timestamp: Date.now(),
      }),
      stopReason: stopped ? "aborted" : "error",
      errorMessage: stopped ? "Stopped" : reasonOf(failure),
    };
    if (reply === undefined) this.#tell(run, { type: "message_start", message: ended });
    this.#tell(run, { type: "message_end", message: ended });
  }

  /** Stops what is under way; done once it has ended. The first that waits then begins the next. */
  async #stop(): Promise<void> {
    const run = this.#run ?? this.#alone;
    if (run === undefined) return;
    run.stop.abort();
    this.#letGo();
    await run.ended.promise;
  }

  #setPaused(pausedAt: number | null): void {
    if (this.#pausedAt === pausedAt) return;
    this.#pausedAt = pausedAt;
    this.#options.frame.emit({ type: "pause_changed", pausedAt });
  }

  #letGo(): void {
    for (const go of this.#held.splice(0)) go();
  }

  /** How prompts ended: after the answers to them, which go out meanwhile. */
  async #tellResults(requests: readonly string[], outcome: Outcome): Promise<void> {
    for (const requestId of new Set(requests)) this.#ended.push({ requestId, outcome });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const { emit } = this.#options.frame;
    for (const { requestId, outcome } of this.#ended.splice(0))
      emit({
        type: "prompt_result",
        requestId,
        agentInvoked: true,
        ...outcome,
        sessionSettled: this.settled,
      });
    this.#tellSettled();
  }

  /** Tells, once after whatever ran, that nothing runs or waits any more. */
  #tellSettled(): void {
    if (!this.settled || !this.#unsettled) return;
    this.#unsettled = false;
    this.#options.frame.emit({ type: "session_settled" });
  }
}

const isEmpty = ({ text, images }: QueuedMessage): boolean => text.trim() === "" && !images?.length;

const queued = ({ text, images }: QueuedMessage): QueuedMessage =>
  images?.length ? { text, images } : { text };

const requestsOf = (messages: readonly Said[]): string[] => messages.map(({ request }) => request);

/** Whether a tool that the last reply calls has no result yet. */
function owesResults(messages: readonly ChatMessage[]): boolean {
  const at = messages.findLastIndex(({ role }) => role === "assistant");
  const reply = messages[at];
  if (reply?.role !== "assistant") return false;
  const calls = reply.content.filter(({ type }) => type === "toolCall").length;
  return messages.slice(at + 1).filter(({ role }) => role === "toolResult").length < calls;
}

/** What a person's message in the chat asked. */
function questionOf({ content }: UserMessage): QueuedMessage {
  if (typeof content === "string") return { text: content };
  return queued({
    text: content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"),
    images: content.flatMap((part) => (part.type === "image" ? [part] : [])),
  });
}

/** What these messages came to. */
function spentIn(
  messages: readonly ChatMessage[],
): Omit<SessionStats, "sessionFile" | "contextUsage"> {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let [userMessages, assistantMessages, toolCalls, cost] = [0, 0, 0, 0];
  for (const message of messages) {
    if (message.role === "user") userMessages += 1;
    if (message.role !== "assistant") continue;
    assistantMessages += 1;
    toolCalls += message.content.filter(({ type }) => type === "toolCall").length;
    if (message.usage === undefined) continue;
    for (const kind of ["input", "output", "cacheRead", "cacheWrite"] as const)
      tokens[kind] += message.usage[kind];
    cost += message.usage.cost.total;
  }
  return { userMessages, assistantMessages, toolCalls, tokens, premiumRequests: 0, cost };
}

/** A reply that was stopped or failed. */
const isBroken = ({ stopReason }: AssistantMessage): boolean =>
  stopReason === "error" || stopReason === "aborted";

/** A reply that nothing is to follow. */
const isWhole = (reply: AssistantMessage): boolean =>
  !isBroken(reply) && reply.stopReason !== "toolUse";

function reasonOf(failure: unknown): string {
  if (failure === undefined) return "The reply ended before it was finished.";
  return failure instanceof Error ? failure.message : String(failure);
}

/** How a run ended, by its last reply. */
function outcomeOf(messages: readonly ChatMessage[]): Outcome {
  const last = messages.findLast((message) => message.role === "assistant");
  if (last?.stopReason === "aborted") return { status: "aborted" };
  if (last?.stopReason !== "error") return { status: "completed" };
  return {
    status: "error",
    error: {
      message: last.errorMessage ?? "The request failed.",
      ...(last.provider === undefined ? {} : { provider: last.provider }),
      ...(last.model === undefined ? {} : { model: last.model }),
      retryable: false,
    },
  };
}
