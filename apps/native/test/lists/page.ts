/**
 * The pages of a course: a browser and a phone, each with its list of chats, its inbox, its dashboard's counts and the
 * chat in front, over its own client, line and device. What they show comes from the app's own hooks and parts
 * (`threads/hooks.ts` runs them); what the person presses goes the way the buttons send it.
 */
import { files } from "../fakeFiles";
import "../fakeReactNative";
import { mock } from "bun:test";
import { resolve } from "node:path";
import { type AppClient, createAppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type FolderPath,
  type RunningChat,
  RunningChatsPort,
  type SessionFile,
  type ThreadId,
} from "@omp-app/contracts";
import { useMemo } from "react";
import type { ChatController, ChatTarget } from "../../../ui/src/chat/controller";
import { LinkReopens } from "../../../ui/src/chat/reopens";
import type { InboxEntry } from "../../../ui/src/inbox/inbox";
import type { NativeChat as Phones } from "../../src/chat";
import { whose } from "../pages/clock";
import { Line, type Way } from "../pages/place";
import { elementsIn, Part } from "../threads/hooks";
import { LISTS_CAN, type World } from "./world";

/** The runs of a page that are over: what one still does here is kept nowhere, as a page that ended does nothing. */
const over = new Set<string>();

/*
 * What a module keeps for as long as its page lives is each run's own: all pages of a course are in one process. A value
 * of such a module stands for that of the run it is used in.
 */
type Module = Record<string, unknown>;
const ui = resolve(import.meta.dir, "../../../ui/src");
const forgets: (() => void)[] = [];
let modules = 0;
const isClass = (of: unknown): boolean =>
  typeof of === "function" && /^class\b/.test(Function.prototype.toString.call(of));
function ownFor(path: string): void {
  const first = require(`${path}?of-nobody`) as Module;
  const own = new Map<string, Module>();
  const mine = (): Module => {
    const run = whose.getStore() ?? "";
    let has = own.get(run);
    if (has === undefined) {
      modules += 1;
      has = require(`${path}?${modules}`) as Module;
      own.set(run, has);
    }
    return has;
  };
  const stands = ([name, value]: [string, unknown]): [string, unknown] => {
    if (isClass(value)) return [name, value];
    if (typeof value === "function")
      return [
        name,
        (...args: unknown[]) => (mine()[name] as (...of: unknown[]) => unknown)(...args),
      ];
    if (typeof value !== "object" || value === null) return [name, value];
    const made = new WeakMap<object, unknown>();
    return [
      name,
      new Proxy(value, {
        get: (_, key) => {
          const of = mine()[name] as Record<PropertyKey, unknown>;
          const field = of[key];
          if (typeof field !== "function") return field;
          if (!made.has(field)) made.set(field, field.bind(of));
          return made.get(field);
        },
      }),
    ];
  };
  mock.module(path, () => Object.fromEntries(Object.entries(first).map(stands)));
  forgets.push(() => own.clear());
}
for (const each of [
  "chat/firstPrompts.ts",
  "chat/savedTitles.ts",
  "chat/sendingHere.ts",
  "chat/unsent.ts",
  "inbox/inbox.ts",
  "standing/persistentChats.ts",
  "chat/windowCache.ts",
])
  ownFor(`${ui}/${each}`);
const connection = resolve(import.meta.dir, "../../src/connection.ts");
mock.module(connection, () => ({
  serverOrigin: () => `https://${device()}`,
}));

const { keepDraftsIn } = await import("../../../ui/src/chat/drafts");
const { fakeKeeper } = await import("../../../ui/src/chat/fakeKeeper");
const { keepLastSeenIn } = await import("../../../ui/src/lastSeen");
const { useDashboardWaiting } = await import("../../../ui/src/dashboard/waiting");
const { inbox, useInbox } = await import("../../../ui/src/inbox/inbox");
const { attend, useRunningInbox } = await import("../../../ui/src/inbox/feed");
const { useRunningChats } = await import("../../../ui/src/sidebar/useRunningChats");
const { useHelperCounts } = await import("../../../ui/src/sidebar/useHelpers");
const { setPersistent } = await import("../../../ui/src/standing/persistentChats");
const { helpersSaid } = await import("../../../ui/src/agents/helpers");
const { NativeChat } = await import("../../src/chat");
const { chatCache, forgetLoadedChatCache } = await import("../../src/chatCache");
const { forgetLoadedHistory } = await import("../../src/chatHistory");
const { drawerItems } = await import("../../src/drawerItems");
const { useInboxFeed } = await import("../../src/inboxFeed");
const { openAgain } = await import("../../src/openAgain");
const phoneList = await import("../../src/useChatList");
// By their paths: the browser's own parts are not typed for the phone.
const load = async <Parts>(path: string): Promise<Parts> => (await import(path)) as Parts;
const browserList = await load<{
  useChatList(client: AppClient, folder: string): BrowserList;
}>("../../../ui/src/sidebar/useChatList");
const { Sidebar } = await load<{ Sidebar(props: Record<string, unknown>): unknown }>(
  "../../../ui/src/sidebar/Sidebar",
);
const { ChatController: Controller } = await import("../../../ui/src/chat/controller");
const { ChatCache } = await load<{
  ChatCache: new () => {
    take(client: AppClient, id: ThreadId): ChatController | undefined;
    keep(client: AppClient, chat: ChatController): void;
    forget(id: ThreadId): void;
  };
}>("../../../ui/src/place/chatCache");
const { deliverUnsent } = await import("../../../ui/src/chat/deliverUnsent");
const { deliverUnsentChats } = await import("../../../ui/src/chat/deliverUnsentChats");

interface BrowserList {
  readonly sessions: readonly SessionFile[];
  readonly older: readonly SessionFile[];
  setPinned(id: string, pinned: boolean): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(session: SessionFile): Promise<void>;
  asPressed(sessions: readonly SessionFile[]): readonly SessionFile[];
}

/** What each device keeps: its texts, and what it showed last. */
const texts = new Map<string, Map<string, string>>();
const lists = new Map<string, Map<string, string>>();
const device = (): string => (whose.getStore() ?? "").split("#")[0] ?? "";
const mine = (of: Map<string, Map<string, string>>): Map<string, string> => {
  if (over.has(whose.getStore() ?? "")) return new Map();
  const kept = of.get(device()) ?? new Map<string, string>();
  of.set(device(), kept);
  return kept;
};

/** Nothing is kept on any device: a course begins. */
export function newDevices(): void {
  texts.clear();
  lists.clear();
  over.clear();
  files.clear();
  for (const forget of forgets) forget();
  forgetLoadedChatCache();
  forgetLoadedHistory();
  Object.assign(window, {
    setTimeout: (...of: Parameters<typeof setTimeout>) => setTimeout(...of),
    clearTimeout: (of?: number) => clearTimeout(of),
    setInterval: (...of: Parameters<typeof setInterval>) => setInterval(...of),
    clearInterval: (of?: number) => clearInterval(of),
  });
  keepDraftsIn({
    get: (key) => fakeKeeper(mine(texts)).get(key),
    set: (key, text) => fakeKeeper(mine(texts)).set(key, text),
    del: (key) => fakeKeeper(mine(texts)).del(key),
    update: (key, change) => fakeKeeper(mine(texts)).update(key, change),
  });
}

export type Section = "Agents" | "Pinned" | "Chats";
/** A row as a list shows it. */
export interface Row {
  readonly id: string;
  readonly section: Section;
  readonly name: string;
  readonly mark: string | null;
  readonly helpers: string | null;
}
interface Shown {
  readonly rows: readonly Row[];
  readonly running: readonly RunningChat[];
  readonly inbox: readonly InboxEntry[];
  /** What waits for the person on the dashboard. */
  readonly waiting: number;
}

/** What both kinds of chat are asked. */
interface Opened {
  readonly threadId: ThreadId | null;
  readonly store: {
    onSendDropped(listener: (message: { readonly text: string }) => void): () => void;
  };
  /** A new chat is to be a persistent agent. */
  beginsPersistent: boolean;
  send(text: string, mode?: never): Promise<void>;
  stop(): Promise<readonly { readonly text: string }[]>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  leaves(): Promise<void>;
}

/** The page's window. */
const window_ = () =>
  document as unknown as { visibilityState: string; hasFocus(): boolean } & EventTarget;

/** A page's life on its device. */
export abstract class Page {
  readonly way: Way = { off: false, slow: false, still: false };
  client!: AppClient;
  hidden = false;
  /** The chat in front of the list. */
  front: Opened | null = null;
  /** What failed, in the app's words: the person was told. */
  readonly told: string[] = [];
  /** Words given back to a message box, of any of its chats. */
  readonly box: string[] = [];
  /** How often it went on to something else. */
  visits = 0;
  run = 0;
  /** What it says of the lists is looked at once it has read them. */
  words = "";
  protected part!: Part<Shown>;
  #lines: Line[] = [];

  constructor(
    readonly world: World,
    readonly name: string,
  ) {}

  protected get owner(): string {
    return `${this.name}#${this.run}`;
  }
  as<T>(run: () => T): T {
    return whose.run(this.owner, run);
  }

  readonly fails = (failure: unknown): void => {
    this.told.push(failure instanceof Error ? failure.message : String(failure));
  };

  get line(): Line | undefined {
    return this.#lines.findLast(({ readyState }) => readyState === 1);
  }
  goesOn(): void {
    for (const line of this.#lines) line.goesOn();
  }
  /** Every line it has is lost, one it opened beside a silent one too. */
  loses(): void {
    for (const line of this.#lines) line.cut(0, 0);
  }

  starts(): void {
    this.as(() => {
      keepLastSeenIn({
        getItem: (key) => mine(lists).get(key) ?? null,
        setItem: (key, value) => void mine(lists).set(key, value),
        removeItem: (key) => void mine(lists).delete(key),
      });
      this.#lines = [];
      this.client = createAppClient({
        url: "ws://place/ws",
        clientName: "test",
        clientVersion: "1",
        knownCapabilities: LISTS_CAN,
        webSocketFactory: () => {
          const line = new Line(this.world, this.way);
          this.#lines.push(line);
          return line;
        },
      });
      this.begins();
    });
  }

  get now(): Shown {
    return this.part.now;
  }
  get rows(): readonly Row[] {
    return this.now.rows;
  }
  /** The chat somebody looks at here. */
  get inView(): ThreadId | null {
    return this.hidden ? null : (this.front?.threadId ?? null);
  }

  protected abstract begins(): void;
  /** Draws it anew: another chat is in front, or other words are searched. */
  protected abstract draws(): void;
  protected abstract chat(id: ThreadId | null): Opened;
  protected abstract leaves(): void;

  /** Opens a chat, or a new one (null). */
  opens(id: string | null): void {
    this.as(() => {
      this.visits += 1;
      this.#stopBox();
      this.leaves();
      this.shows(this.chat(id as ThreadId | null));
    });
  }
  #stopBox = (): void => undefined;
  protected shows(chat: Opened): void {
    this.#stopBox();
    this.front = chat;
    const stop = chat.store.onSendDropped(({ text }) => this.#takesBack(text));
    this.#stopBox = () => void stop();
    this.draws();
  }
  /** Whether a box that is not on the screen is kept with these words in it. */
  keeps(text: string): boolean {
    return this.as(() => [...mine(texts)]).some(([key, raw]) => {
      if (key === "chat-outbox" || key === "chat-asked-back") return false;
      const of: unknown = JSON.parse(raw);
      const words = typeof of === "object" && of !== null && "text" in of ? String(of.text) : "";
      return words.split("\n\n").includes(text);
    });
  }
  goesBack(): void {
    this.as(() => {
      this.visits += 1;
      this.#stopBox();
      this.leaves();
      this.front = null;
      this.draws();
    });
  }
  /** Into the message box, unless the run it was said in is over: its box went with it. */
  #takesBack(text: string): void {
    if (over.has(whose.getStore() ?? "")) return;
    // As the message box does (`withRestored`): what it holds already is not put in twice.
    if (!this.box.includes(text)) this.box.push(text);
  }

  searches(words: string): void {
    this.words = words;
    this.as(() => this.draws());
  }

  /** What the person does to the chat in front. */
  does(run: (chat: Opened) => Promise<unknown>): void {
    const { front } = this;
    if (front !== null) this.as(() => void run(front).catch(this.fails));
  }

  sends(text: string): void {
    this.does(async (chat) => {
      try {
        await chat.send(text);
      } catch (failure) {
        this.#takesBack(text);
        throw failure;
      }
    });
  }
  /** Stops the reply of the chat in front. */
  stopsReply(): void {
    this.does(async (chat) => {
      for (const { text } of await chat.stop()) this.#takesBack(text);
    });
  }

  abstract renames(id: string, name: string): Promise<void>;
  abstract pins(id: string, pinned: boolean): Promise<void>;
  abstract deletes(id: string): Promise<void>;
  /** Whether the page has the chat's saved row, with what can be done to it. */
  abstract can(id: string): boolean;
  moves(id: string, toAgents: boolean): Promise<unknown> {
    return this.as(() => setPersistent(this.client, id as ThreadId, toAgents));
  }
  /** Ends the program of a chat, from the running list. */
  stops(id: string): Promise<unknown> {
    return this.as(() => this.client.port(RunningChatsPort).stop({ threadId: id as ThreadId }));
  }

  looksAway(hidden: boolean): void {
    this.hidden = hidden;
    this.as(() => this.draws());
  }

  /** The device ends it at once: nothing it does after this reaches the server or what it keeps. */
  ends(): void {
    const { owner } = this;
    over.add(owner);
    const kept = new Map(files);
    this.line?.cut(0, 0);
    this.as(() => {
      this.#stopBox();
      this.leaves();
      this.part.leaves();
      this.client.dispose();
    });
    files.clear();
    for (const [key, text] of kept) files.set(key, text);
    this.world.clock.leaves(owner);
    this.run += 1;
    this.front = null;
    this.words = "";
  }

  /** What it shows, for a page opened anew to show the same; `isNameless`: what it calls a chat is left out. */
  says(isNameless: (id: string) => boolean): Record<string, unknown> {
    const { rows, running, waiting } = this.now;
    const states = ["working", "waiting", "paused", "idle"] as const;
    return {
      rows: rows.map(({ section, id, name, mark, helpers }) =>
        [section, id, isNameless(id) ? "…" : name, mark, helpers].join(" | "),
      ),
      dashboard: states.map((state) => running.filter((each) => each.state === state).length),
      waiting,
      titles: running
        .map(({ threadId, title }) => `${threadId} "${isNameless(threadId) ? "…" : title}"`)
        .sort(),
    };
  }
}

export class Browser extends Page {
  #list!: BrowserList;
  #stops: (() => void)[] = [];

  protected begins(): void {
    this.part = new Part(this.#body);
    const { client, world } = this;
    this.#stops = [deliverUnsentChats(client, world.work as FolderPath)];
  }

  readonly #body = (): Shown => {
    const { client, world } = this;
    const running = useRunningChats(client);
    const list = browserList.useChatList(client, world.work);
    this.#list = list;
    useRunningInbox(running, (id) => this.front?.threadId === id);
    const waiting = useDashboardWaiting(client);
    const front = this.front?.threadId ?? null;
    const none = (): void => undefined;
    const drawn = Sidebar({
      client,
      folderMenu: null,
      folder: world.work,
      home: world.folder,
      list,
      running,
      middle: { chat: front, under: front, agent: null, helper: null },
      hidden: false,
      onOpen: none,
      onNewChat: none,
      onPrefetch: none,
      onDelete: () => none,
      onStopRunning: async () => undefined,
      onSettings: none,
      onAgent: none,
      onHelper: none,
      onAllHelpers: none,
      onToAll: none,
      onDashboard: none,
      dashboardWaiting: waiting,
      onAddTodo: async () => undefined,
      onWhatsNew: none,
      onShortcuts: none,
      places: {},
      phone: false,
      connection: null,
    });
    const counts = useHelperCounts(client);
    const elements = elementsIn(drawn);
    // Its search field is filled by the person.
    const field = elements.find(({ props }) => props["aria-label"] === "Search chats");
    if (field !== undefined && field.props.value !== this.words)
      (field.props.onChange as (event: unknown) => void)({ target: { value: this.words } });
    const rows = elements.flatMap(({ props }) => {
      if (typeof props.onFold !== "function" || typeof props.label !== "string") return [];
      const section = props.label as Section;
      return elementsIn(props.children).flatMap(({ props: row }): Row[] => {
        if (typeof row.id !== "string" || !("state" in row)) return [];
        const count = counts.get(row.id as ThreadId);
        return [
          {
            id: row.id,
            section,
            name: String(row.title),
            mark: row.state as string | null,
            helpers: count === undefined ? null : helpersSaid(count.working, count.recent),
          },
        ];
      });
    });
    return { rows, running, inbox: useInbox(), waiting };
  };

  protected draws(): void {
    this.part.becomes(this.#body);
    this.#sees();
  }

  /** The chat in front is seen: `App`. */
  #sees(): void {
    if (!this.hidden) inbox.seen(this.inView);
  }

  protected chat(id: ThreadId | null): Opened {
    const folder = this.world.work as FolderPath;
    const session = this.#list.sessions.find((each) => each.id === id);
    const target =
      id === null
        ? { kind: "new" as const, folder }
        : { kind: "existing" as const, threadId: id, sessionFile: session?.sessionFile ?? null };
    this.#opened += 1;
    return this.#takes(target) as unknown as Opened;
  }

  /** The chats it keeps open after it moved on from them, and which those are. */
  #cache = new ChatCache();
  #kept = new Set<ThreadId>();
  #isOver = false;
  #takes(target: ChatTarget): ChatController {
    const kept =
      target.kind === "existing" ? this.#cache.take(this.client, target.threadId) : undefined;
    if (kept === undefined) return this.#pane(target);
    this.#follows(kept, target);
    return kept;
  }

  readonly #reopens = new LinkReopens();
  /** How many chats it opened. */
  #opened = 0;
  #stopPane = (): void => undefined;
  /** A chat as its pane has it (`useOpenedChat`): one that asks for it is opened afresh in its place. */
  #pane(target: ChatTarget): ChatController {
    const folder = this.world.work as FolderPath;
    const chat: ChatController = new Controller(this.client, target, folder, "pane");
    attend(chat, (of) => of === this.inView);
    chat.open().catch(() => undefined);
    this.#follows(chat, target);
    return chat;
  }
  #follows(chat: ChatController, target: ChatTarget): void {
    const stopFollowing = this.#reopens.follow(chat.store);
    const stopAsks = chat.onPaneAsk((ask) => {
      if (ask.kind !== "reopen") return;
      if (!this.#reopens.take(`${this.#opened}`)) {
        chat.notReopened();
        return;
      }
      this.as(() => {
        const { threadId, sessionFile } = chat;
        const hasBegun = target.kind === "new" && chat.store.hasMessages && sessionFile !== null;
        this.#stopPane();
        if (threadId === null) void chat.dispose().catch(() => undefined);
        else this.#keeps(threadId, chat);
        const next = this.#takes(
          hasBegun && threadId !== null ? { kind: "existing", threadId, sessionFile } : target,
        );
        if (next !== chat) next.draft.goesOnFrom(chat.draft);
        this.shows(next as unknown as Opened);
      });
    });
    this.#stopPane = () => {
      stopAsks();
      stopFollowing();
    };
  }
  #keeps(threadId: ThreadId, chat: ChatController): void {
    this.#kept.add(threadId);
    this.#cache.keep(this.client, chat);
  }

  protected leaves(): void {
    this.#stopPane();
    const { front } = this;
    if (front === null) return;
    if (this.#isOver || front.threadId === null) void front.leaves().catch(() => undefined);
    else this.#keeps(front.threadId, front as unknown as ChatController);
  }

  override ends(): void {
    this.as(() => {
      for (const stop of this.#stops) stop();
      for (const id of this.#kept) this.#cache.forget(id);
    });
    this.#isOver = true;
    super.ends();
    this.#isOver = false;
    this.#cache = new ChatCache();
    this.#kept = new Set();
  }

  override stops(id: string): Promise<unknown> {
    return super.stops(id).finally(() => this.as(() => this.#cache.forget(id as ThreadId)));
  }

  override looksAway(hidden: boolean): void {
    super.looksAway(hidden);
    const page = window_();
    page.visibilityState = hidden ? "hidden" : "visible";
    this.as(() => {
      page.dispatchEvent(new Event("visibilitychange"));
      this.#sees();
    });
  }

  renames(id: string, name: string): Promise<void> {
    return this.as(() => this.#list.rename(id, name));
  }
  pins(id: string, pinned: boolean): Promise<void> {
    return this.as(() => this.#list.setPinned(id, pinned));
  }
  deletes(id: string): Promise<void> {
    const session = [...this.#list.sessions, ...this.#list.older].find((each) => each.id === id);
    if (session === undefined) return Promise.resolve();
    return this.as(() => {
      if (this.front?.threadId === id) this.goesBack();
      this.#cache.forget(id as ThreadId);
      return this.#list.remove(session);
    });
  }
  can(id: string): boolean {
    return this.#list.sessions.some((each) => each.id === id);
  }
}

export class Phone extends Page {
  #stopDelivering = (): void => undefined;
  #stopAgain = (): void => undefined;
  #list!: ReturnType<typeof phoneList.useChatList>;
  #opening = 0;

  protected begins(): void {
    this.part = new Part(this.#body);
    const { client } = this;
    // As `App` does.
    this.#stopDelivering = deliverUnsent(
      client,
      (left) =>
        new NativeChat(
          client,
          "threadId" in left
            ? { kind: "existing", threadId: left.threadId, folder: null }
            : { kind: "new", folder: left.folder, home: left.key },
        ),
    );
  }

  override ends(): void {
    this.as(() => this.#stopDelivering());
    super.ends();
  }

  readonly #body = (): Shown => {
    const { client } = this;
    const list = phoneList.useChatList(client);
    this.#list = list;
    const running = useRunningChats(client);
    const counts = useHelperCounts(client);
    const front = this.inView;
    useInboxFeed(client, running, front, () => undefined);
    const waiting = useDashboardWaiting(client);
    // biome-ignore lint/correctness/useExhaustiveDependencies: another chat in front makes another set, as the screen does.
    const open = useMemo(() => new Set(front === null ? [] : [front as string]), [front]);
    const { words } = this;
    // biome-ignore lint/correctness/useExhaustiveDependencies: a search asks for the older chats once, as it begins.
    useMemo(() => {
      if (words !== "") list.readOlder();
    }, [words, list.readOlder]);
    let section: Section = "Chats";
    const rows = drawerItems(list, [], words, new Set(), open).flatMap((item): Row[] => {
      if (item.kind === "header") section = item.title as Section;
      if (item.kind !== "row") return [];
      const { id, title, mark } = item.row;
      const count = counts.get(id);
      const helpers = count === undefined ? null : helpersSaid(count.working, count.recent);
      return [{ id, section, name: title, mark, helpers }];
    });
    return { rows, running, inbox: useInbox(), waiting };
  };

  protected draws(): void {
    this.part.becomes(this.#body);
  }

  protected chat(id: ThreadId | null): Opened {
    const folder = this.world.work as FolderPath;
    const target =
      id === null
        ? { kind: "new", folder }
        : { kind: "existing", threadId: id, folder, sessionFile: null };
    const chat = new NativeChat(this.client, target as never, chatCache(`https://${this.name}`));
    this.#opening += 1;
    const opening = this.#opening;
    const opens = (): void => {
      this.#stopAgain();
      chat.open().then(() => undefined, notOpen);
    };
    const notOpen = (why: unknown): void => {
      if (opening !== this.#opening) return;
      this.#stopAgain();
      this.#stopAgain = this.as(() => openAgain(this.client, why, opens));
    };
    (chat as Phones).onRefused(notOpen);
    opens();
    return chat as unknown as Opened;
  }

  protected leaves(): void {
    this.#opening += 1;
    this.#stopAgain();
    void this.front?.leaves().catch(() => undefined);
  }

  renames(id: string, name: string): Promise<void> {
    return this.as(() => this.#list.rename(id as ThreadId, name));
  }
  pins(id: string, pinned: boolean): Promise<void> {
    return this.as(() => this.#list.setPinned(id as ThreadId, pinned));
  }
  deletes(id: string): Promise<void> {
    const row = [...this.#list.rows, ...this.#list.persistent, ...this.#list.older].find(
      (each) => each.id === id,
    );
    if (row === undefined || row.file === null) return Promise.resolve();
    return this.as(() => {
      if (this.front?.threadId === id) this.goesBack();
      return this.#list.remove(row);
    });
  }
  can(id: string): boolean {
    return this.#list.rows.some((each) => each.id === id && each.file !== null);
  }
}

/** The name of a chat, given in its own title: the way the chat's page asks for it. */
export const renamedInChat = (page: Page, id: string, name: string): Promise<unknown> =>
  page.as(() => page.client.port(ChatSessionPort).rename({ threadId: id as ThreadId, name }));
