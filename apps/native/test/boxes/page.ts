/**
 * The pages of a course, each with the chat it shows and that chat's message box: the app's own box, with its hooks, its
 * draft and what it keeps on its device. What the person does goes in where his finger does: the field, a key, a row.
 */
import { files } from "../fakeFiles";
import { picker, sheet } from "./standIns";
import "./own";
import type { AppClient } from "@omp-app/client";
import type { CapabilityKey, FolderPath, SessionFilePath, ThreadId } from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChatSnapshot, ChatStore } from "../../../ui/src/chat/store";
import type { NativeChat as Phones } from "../../src/chat";
import {
  asKept,
  asListed,
  type ChatPanes,
  chatPanes,
  freeHome,
  frontPane,
  type KeptChats,
  keptOf,
  keptUnlisted,
  NO_CHATS,
  type OpenedChat,
  type PanesAction,
  restored,
} from "../../src/chatPanes";
import { LISTS_CAN, type World } from "../lists/world";
import { whose } from "../pages/clock";
import { Life } from "../pages/life";
import { device, mine, over } from "../pages/own";
import { drawsIn, elementsIn, Part } from "../threads/hooks";
import { newWindows } from "./window";

const { keepDraftsIn } = await import("../../../ui/src/chat/drafts");
const { fakeKeeper } = await import("../../../ui/src/chat/fakeKeeper");
const { deliverUnsent } = await import("../../../ui/src/chat/deliverUnsent");
const { chatIsGone } = await import("../../../ui/src/chat/openFailure");
const { boxAttachments } = await import("../../src/boxAttachments");
const { backToBox } = await import("../../src/boxBack");
const { NativeChat } = await import("../../src/chat");
const { chatCache, forgetLoadedChatCache } = await import("../../src/chatCache");
const { forgetLoadedHistory } = await import("../../src/chatHistory");
const { openAgain } = await import("../../src/openAgain");
// By a name TypeScript does not follow: the phone's own parts are typed for React Native.
const COMPOSER = "../../src/Composer";
const { Composer } = (await import(COMPOSER)) as { Composer: unknown };

export const BOXES_CAN: readonly CapabilityKey[] = [
  ...LISTS_CAN,
  "host.drafts",
  "host.workspace-files",
] as readonly CapabilityKey[];

/** The texts each device keeps. */
const texts = new Map<string, Map<string, string>>();

/** Nothing is kept on any device: a course begins. */
export function newDevices(): void {
  texts.clear();
  newWindows();
  files.clear();
  sheet.shown = null;
  forgetLoadedChatCache();
  forgetLoadedHistory();
  keepDraftsIn({
    get: (key) => fakeKeeper(mine(texts)).get(key),
    set: (key, text) => fakeKeeper(mine(texts)).set(key, text),
    del: (key) => fakeKeeper(mine(texts)).del(key),
    update: (key, change) => fakeKeeper(mine(texts)).update(key, change),
  });
}
/** What a page that ended still writes is not written: its files are its device's. */
for (const does of ["set", "delete"] as const) {
  const plain = Map.prototype[does] as (...of: unknown[]) => unknown;
  Object.assign(files, {
    [does]: (...of: unknown[]) =>
      over.has(whose.getStore() ?? "") ? files : plain.apply(files, of),
  });
}

/** The chat a box is of: its id, or the new chat of a device while nothing was said in it. */
export type Whose = string;
export const newChatOf = (page: Page): Whose => `new chat of ${page.device}`;

/** What a box shows. */
export interface Shown {
  readonly of: Whose;
  readonly text: string;
  /** The pictures and files at it, by what they hold and are called. */
  readonly pictures: readonly string[];
  readonly files: readonly string[];
}
export type Queue = "steering" | "followUp";
export interface Waits {
  readonly message: string;
  readonly queue: Queue;
}
export type Props = Readonly<Record<string, unknown>>;
export type Press = () => void;

export abstract class Page extends Life<World> {
  constructor(world: World, name: string, device = name) {
    super(world, name, BOXES_CAN, device);
  }

  /** The chat it shows: null for a new one without an id. */
  abstract get chatId(): ThreadId | null;
  abstract get isNew(): boolean;
  abstract get snapshot(): ChatSnapshot | null;
  /** The box on the screen; null: none is there. */
  abstract get box(): Shown | null;
  /** What the box holds by now, ahead of what is drawn. */
  abstract get text(): string;
  /** What each mention's label stands for in the box. */
  abstract get links(): ReadonlyMap<string, string>;

  /** Whether somebody looks at it, with the field there to type in. */
  get canType(): boolean {
    return !this.hidden && this.box !== null;
  }

  /** Opens a chat, or a new one (null). */
  abstract opens(id: string | null): void;
  /** An iPad: another of the windows side by side comes to the front; false: there is none. */
  turns(_by: number): boolean {
    return false;
  }
  /** An iPad: opens a chat in a window of its own, beside the one in front. */
  opensBeside(_id: string): boolean {
    return false;
  }
  /** An iPad: the boxes of the new chats in its other windows. */
  get behind(): readonly Shown[] {
    return [];
  }
  /** Another drawing of it: it is looked at again. */
  abstract looksAway(hidden: boolean): void;
  /** It ends: the phone's app by iOS, a browser's tab as it is loaded again or closed for another. */
  goesAway(_isNewTab: boolean): void {
    this.ends();
  }

  /** The field says that it holds `next` now, with the caret at `caret`. */
  abstract types(next: string, caret: number): void;
  /** Presses Send; false: it cannot be pressed. */
  abstract sends(): boolean;
  /** What sends it for after the reply; null: there is none to wait for. */
  abstract sendsLater(): (() => boolean) | null;
  /** A file is still on its way: a message said now waits for it. */
  abstract get isUploading(): boolean;
  /** Send was pressed, and the message goes by itself once it can. */
  abstract get isWaiting(): boolean;
  abstract stops(): boolean;
  abstract pauses(): boolean;
  abstract takesBack(waits: Waits): void;
  abstract edits(entry: string): void;
  /** The quick prompts: what sends one, or puts it in the box. */
  abstract quick(sends: boolean): Promise<((prompt: string) => void) | null>;
  /** A recording began: what is called with its words, seconds later. */
  abstract speaks(): (words: string, sends: boolean) => void;
  /** Chooses a row of the `@` menu that is open. */
  abstract mentions(row: Row): boolean;
  abstract adds(what: Added): Promise<void>;
  /** Takes this picture or file out. */
  abstract removes(name: string): boolean;

  /** The person's messages in it, as Edit finds them. */
  get said(): readonly { readonly id: string; readonly text: string }[] {
    return (this.snapshot?.entries ?? []).flatMap((entry) => {
      if (entry.type !== "message" || entry.message.role !== "user") return [];
      const { content } = entry.message as { readonly content: unknown };
      return [{ id: entry.id, text: JSON.stringify(content) }];
    });
  }
  /** What waits for the reply here, or is on its way there. */
  get waiting(): readonly Waits[] {
    const { queue, going } = this.snapshot ?? {};
    return [
      ...(queue?.steering ?? []).map((message) => ({ message, queue: "steering" as const })),
      ...(queue?.followUp ?? []).map((message) => ({ message, queue: "followUp" as const })),
      ...(going ?? []).map(({ text, queue }) => ({ message: text, queue })),
    ];
  }
}

/** A row of the `@` menu, as each app's menu has it. */
export type Row =
  | { readonly kind: "chat"; readonly chat: { readonly id: ThreadId; readonly name: string } }
  | { readonly kind: "page"; readonly name: string };
export interface Added {
  readonly kind: "picture" | "file";
  readonly name: string;
  /** How long Photos or Files takes to bring it. */
  readonly afterMs: number;
}

const pictureOf = (name: string): string => Buffer.from(name).toString("base64");
export const nameOfPicture = (data: string): string => Buffer.from(data, "base64").toString();

interface Drawn {
  readonly chat: Phones;
  readonly snapshot: ChatSnapshot;
  /** What `Composer` gives its `MessageBox`, and all elements that is made of. */
  readonly given: Props;
  readonly elements: ReturnType<typeof elementsIn>;
}

/** What the chat's screen tells its owner (`Navigator`), and the phone its field. */
interface Host {
  /** What is typed in each chat's box, by its window: for as long as the app runs. */
  readonly drafts: Map<string, string>;
  readonly act: (action: PanesAction) => void;
  readonly lost: (key: string) => void;
  readonly gone: (key: string) => void;
  readonly fieldHas: (field: Props | undefined) => void;
}

/** The chat's screen, as far as its message box needs it (`ChatScreen`). */
function useScreen(client: AppClient, { key, target }: OpenedChat, host: Host): Drawn {
  const chat = useMemo(
    () => new NativeChat(client, target, chatCache(`https://${device()}`)),
    [client, target],
  );
  const [failure, setFailure] = useState<{ readonly why: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const notOpen = useCallback(
    (why: unknown) => {
      setFailure({ why });
      if (chatIsGone(why)) host.gone(key);
    },
    [key, host],
  );
  useEffect(() => {
    const stops = [
      chat.onGone(() => host.lost(key)),
      chat.onRefused(notOpen),
      chat.onMoved((threadId) => host.act({ type: "named", key, threadId })),
      chat.onBegun(() => host.act({ type: "begun", key })),
    ];
    return () => {
      for (const stop of stops) stop();
      void chat.leaves();
    };
  }, [chat, notOpen, key, host]);
  useEffect(() => {
    void attempt;
    let current = true;
    setFailure(null);
    chat.open().then(
      () => {
        const { threadId } = chat;
        if (current && threadId !== null) host.act({ type: "named", key, threadId });
      },
      (why: unknown) => {
        if (current) notOpen(why);
      },
    );
    return () => {
      current = false;
    };
  }, [chat, attempt, notOpen, key, host]);
  useEffect(() => {
    if (failure === null) return;
    return openAgain(client, failure.why, () => setAttempt((count) => count + 1));
  }, [client, failure]);
  const snapshot = useSyncExternalStore(chat.store.subscribe, chat.store.getSnapshot);
  const [draft] = useState(() => host.drafts.get(key) ?? "");
  const keepTyped = useCallback(
    (text: string) => {
      if (text === "") host.drafts.delete(key);
      else host.drafts.set(key, text);
    },
    [key, host],
  );
  const composer = drawsIn(Composer, {
    client,
    chat,
    title: "A chat",
    working: snapshot.working,
    stoppable: snapshot.activity !== null,
    queue: snapshot.queue,
    going: snapshot.going,
    stopping: snapshot.stopping,
    draft,
    onDraft: keepTyped,
    onSending: () => undefined,
    model: snapshot.model,
    thinking: snapshot.thinkingLevel,
    planMode: snapshot.planMode,
    mention: null,
    sheetAsked: 0,
    pausedAt: snapshot.pausedAt,
    sent: [],
    onBtw: () => undefined,
    onRoles: () => undefined,
    pills: () => null,
    gutter: 0,
  });
  const { type, props: given } = composer as { readonly type: unknown; readonly props: Props };
  const elements = elementsIn(drawsIn(type, given) as ReactNode);
  const field = elements.find(({ props }) => props.accessibilityLabel === "Message")?.props;
  useEffect(() => host.fieldHas(field));
  return { chat, snapshot, given, elements };
}

export class Phone extends Page {
  /** Its window, by the app's own rules for it. */
  #panes: ChatPanes = NO_CHATS;
  /** The chats it opened again though nothing said that the server has them. */
  readonly #unlisted = new Set<string>();
  /** The chats' screens, by their windows. */
  readonly #parts = new Map<string, Part<Drawn>>();
  #made = 0;
  #drafts = new Map<string, string>();
  #stopDelivering: Press = () => undefined;
  /** Whether the list has as many chats as it can: it may leave out one that is there. */
  readonly #isListFull: boolean;
  /** Whether chats open side by side in it. */
  readonly #isPad: boolean;
  /** What it opens on (`lastChat.ts`). */
  #saved: KeptChats | null = null;

  constructor(world: World, name: string, isListFull: boolean, isPad: boolean) {
    super(world, name);
    this.#isListFull = isListFull;
    this.#isPad = isPad;
  }

  protected begins(): void {
    const { client } = this;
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
    this.#begin();
  }

  protected closes(): void {
    this.#stopDelivering();
    for (const part of this.#parts.values()) part.leaves();
    this.#parts.clear();
    this.#panes = NO_CHATS;
    this.#unlisted.clear();
    this.#drafts = new Map();
  }

  #newChat(home = freeHome(this.#panes, frontPane(this.#panes)?.key ?? null)): OpenedChat {
    this.#made += 1;
    const target = { kind: "new", folder: this.world.work as FolderPath, home } as const;
    return { key: `new-${this.#made}`, target, threadId: null };
  }
  #existing(threadId: ThreadId): OpenedChat {
    const chat = this.world.chats.get(threadId);
    const sessionFile = (chat?.isThere === true ? chat.file.path : null) as SessionFilePath | null;
    const folder = this.world.work as FolderPath;
    return { key: threadId, target: { kind: "existing", threadId, folder, sessionFile }, threadId };
  }
  /** What takes the place of a chat that is gone. */
  #instead(): OpenedChat {
    const newest = [...this.world.chats.values()].filter(({ isThere }) => isThere).at(-1);
    return newest === undefined ? this.#newChat() : this.#existing(newest.id as ThreadId);
  }
  /**
   * What it opens on (`Navigator`): the chat shown last while the server has it, listed or running, or while a full list
   * may leave it out; else the newest, or a new one.
   */
  #begin(): void {
    const folder = this.world.work as FolderPath;
    const back =
      this.#saved === null
        ? null
        : restored(this.#saved, (kept) => {
            const chat = this.world.chats.get(kept.threadId);
            if (chat?.isThere === true) return asListed(kept, this.#existing(kept.threadId));
            if (chat?.omp?.alive === true) return asKept(kept, folder);
            const blind = keptUnlisted(kept, { folder, full: this.#isListFull });
            if (blind !== null) this.#unlisted.add(blind.key);
            return blind;
          });
    this.#act(
      back?.whole === true
        ? { type: "restore", panes: back.panes }
        : { type: "open", chat: this.#instead() },
    );
  }

  opens(id: string | null): void {
    this.as(() =>
      this.#act({
        type: "open",
        chat: id === null ? this.#newChat() : this.#existing(id as ThreadId),
      }),
    );
  }

  override turns(by: number): boolean {
    const front = frontPane(this.#panes)?.key;
    const others = this.#panes.panes.filter(({ key }) => key !== front);
    const other = others[Math.floor(by * others.length)];
    if (other === undefined) return false;
    this.as(() => this.#act({ type: "front", key: other.key }));
    return true;
  }
  override opensBeside(id: string): boolean {
    if (!this.#isPad) return false;
    this.as(() => this.#act({ type: "beside", chat: this.#existing(id as ThreadId) }));
    return true;
  }

  /** The window goes on: a chat that comes into it is drawn before the one that was there lets go. */
  #act(action: PanesAction): void {
    const was = frontPane(this.#panes)?.key;
    this.#panes = chatPanes(this.#panes, action);
    this.#saved = keptOf(this.#panes) ?? this.#saved;
    const isFront = (key: string): boolean => frontPane(this.#panes)?.key === key;
    if (was === undefined || !isFront(was)) this.#field = { text: "", caret: 0, placed: undefined };
    const gone = [...this.#parts].filter(
      ([key]) => !this.#panes.panes.some((pane) => pane.key === key),
    );
    for (const [key] of gone) this.#parts.delete(key);
    for (const pane of this.#panes.panes) {
      if (this.#parts.has(pane.key)) continue;
      const host: Host = {
        drafts: this.#drafts,
        act: (action) => this.#act(action),
        lost: (key) => this.#isLost(key),
        gone: (key) => this.#isGone(key),
        fieldHas: (field) => {
          if (isFront(pane.key)) this.#fieldHas(field);
        },
      };
      this.#parts.set(
        pane.key,
        new Part(
          () => useScreen(this.client, pane, host),
          () => {
            for (const [, part] of gone.splice(0)) part.leaves();
          },
        ),
      );
    }
    for (const [, part] of gone) part.leaves();
    const now = this.#now;
    if (now === null || isFront(was ?? "")) return;
    this.#fieldHas(this.#key("Message"));
  }

  /** The server lost a new chat with nothing in it. */
  #isLost(key: string): void {
    const target = this.#panes.panes.find((pane) => pane.key === key)?.target;
    if (target?.kind !== "new") return;
    const next = this.#newChat(target.home);
    const text = this.#drafts.get(key);
    if (text !== undefined) this.#drafts.set(next.key, text);
    this.#act({ type: "replace", key, chat: next });
  }
  /** The server has no such chat. */
  #isGone(key: string): void {
    if (!this.#unlisted.has(key) || !this.#panes.panes.some((pane) => pane.key === key)) return;
    const text = this.#drafts.get(key) ?? "";
    if (text.trim() === "") {
      this.#act({ type: "gone", key, next: this.#instead() });
      return;
    }
    const next = this.#newChat(freeHome(this.#panes, key));
    this.#drafts.set(next.key, text);
    this.#act({ type: "replace", key, chat: next });
  }

  /** iOS's field: its caret stays as far from the end as it was when other text comes in, and it tells of that. */
  #field = { text: "", caret: 0, placed: undefined as unknown };
  #fieldHas(props: Props | undefined): void {
    if (props === undefined) return;
    const { text, caret, placed } = this.#field;
    const value = String(props.value);
    const selection = props.selection as { readonly start: number } | undefined;
    let at = Math.max(0, value.length - (text.length - caret));
    if (selection !== undefined && selection !== placed) at = selection.start;
    if (value === text && at === caret) return;
    this.#field = { text: value, caret: at, placed: selection };
    this.#selects(props, at);
  }
  #selects(field: Props, at: number): void {
    (field.onSelectionChange as (event: unknown) => void)({
      nativeEvent: { selection: { start: at, end: at } },
    });
  }

  get #now(): Drawn | null {
    return this.#parts.get(frontPane(this.#panes)?.key ?? "")?.now ?? null;
  }
  get chatId(): ThreadId | null {
    return this.#now?.chat.threadId ?? null;
  }
  get isNew(): boolean {
    return (
      frontPane(this.#panes)?.target.kind === "new" && this.#now?.chat.store.hasMessages !== true
    );
  }
  get snapshot(): ChatSnapshot | null {
    return this.#now?.chat.store.getSnapshot() ?? null;
  }
  get store(): ChatStore | null {
    return this.#now?.chat.store ?? null;
  }
  get links(): ReadonlyMap<string, string> {
    return this.#now?.chat.draft.links ?? new Map();
  }
  get box(): Shown | null {
    const now = this.#now;
    if (now === null) return null;
    return this.#shownOf(
      now,
      this.isNew || now.chat.threadId === null ? newChatOf(this) : now.chat.threadId,
    );
  }
  override get behind(): readonly Shown[] {
    const front = frontPane(this.#panes)?.key;
    return this.#panes.panes.flatMap(({ key, target }) => {
      const drawn = this.#parts.get(key)?.now;
      if (key === front || target.kind !== "new" || drawn === undefined) return [];
      if (drawn.chat.store.hasMessages) return [];
      return [this.#shownOf(drawn, `${newChatOf(this)}, window ${key}`)];
    });
  }
  #shownOf(now: Drawn, of: string): Shown {
    const items = this.as(() => boxAttachments.of(now.chat.box));
    return {
      of,
      text: this.#textOf(now),
      pictures: items.flatMap((item) =>
        item.kind === "image" ? [nameOfPicture(item.picked.image.data)] : [],
      ),
      files: items.flatMap((item) => (item.kind === "file" ? [item.name] : [])),
    };
  }
  #textOf({ given }: Drawn): string {
    const { current } = given.ref as { current: { text(): string } | null };
    return current?.text() ?? "";
  }
  get text(): string {
    return this.#now === null ? "" : this.#textOf(this.#now);
  }

  /** The key with one of these labels, as it is drawn. */
  #key(...labels: readonly string[]): Props | undefined {
    return this.#now?.elements.find(({ props }) =>
      labels.includes(String(props.accessibilityLabel)),
    )?.props;
  }
  #presses(...labels: readonly string[]): boolean {
    const key = this.#key(...labels);
    if (key === undefined || key.disabled === true) return false;
    this.as(key.onPress as Press);
    return true;
  }
  /** A panel in the keyboard's place: what is in it, once it is open. */
  async #panel(label: string, part: string): Promise<Props | undefined> {
    const has = () => this.#now?.elements.find(({ props }) => part in props)?.props;
    if (has() === undefined) {
      this.#presses(label);
      await this.world.clock.rests();
    }
    return has();
  }

  types(next: string, caret: number): void {
    this.as(() => {
      const field = this.#key("Message") as Props;
      (field.onFocus as Press)();
      this.#field = { ...this.#field, text: next, caret };
      (field.onChangeText as (next: string) => void)(next);
      this.#selects(field, caret);
    });
  }
  sends(): boolean {
    return this.#presses("Send");
  }
  sendsLater(): (() => boolean) | null {
    const key = this.#key("Send");
    if (key === undefined || key.disabled === true || this.snapshot?.working !== true) return null;
    return () => {
      this.as(key.onLongPress as Press);
      const { shown } = sheet;
      sheet.shown = null;
      if (shown === null || shown.options[0] !== "After this reply") return false;
      this.as(() => shown.picks(0));
      return true;
    };
  }
  get isUploading(): boolean {
    const now = this.#now;
    if (now === null) return false;
    return this.as(() => boxAttachments.of(now.chat.box)).some(
      (item) => item.kind === "file" && !item.done && item.failed === null,
    );
  }
  get isWaiting(): boolean {
    return this.isUploading;
  }
  stops(): boolean {
    return this.#presses("Stop");
  }
  pauses(): boolean {
    const drawn = elementsIn(this.#now?.given.keys as ReactNode);
    const key = drawn.find(({ props }) =>
      ["Pause", "Resume"].includes(String(props.accessibilityLabel)),
    );
    if (key === undefined) return false;
    this.as(key.props.onPress as Press);
    return true;
  }
  takesBack({ message, queue }: Waits): void {
    const top = this.#now?.given.top as { readonly props: Props } | undefined;
    if (top === undefined) return;
    const { props } = top;
    this.as(() => (props.onEdit as (message: string, queue: Queue) => void)(message, queue));
  }
  /** As `ChatScreen`: one Edit at a time. */
  readonly #editing = new Set<unknown>();
  edits(entry: string): void {
    const chat = this.#now?.chat;
    if (chat === undefined || this.#editing.has(chat)) return;
    this.#editing.add(chat);
    this.as(() =>
      chat
        .rewind(entry)
        .then((back) => (back === null ? undefined : backToBox(this.client, chat, [back])))
        .catch(this.fails)
        .finally(() => this.#editing.delete(chat)),
    );
  }
  async quick(sends: boolean): Promise<((prompt: string) => void) | null> {
    const panel = await this.#panel("Quick prompts", "onPut");
    if (panel === undefined) return null;
    const does = (sends ? panel.onSend : panel.onPut) as (prompt: string) => void;
    return (prompt) => this.as(() => does(prompt));
  }
  speaks(): (words: string, sends: boolean) => void {
    const spoken = this.#now?.given.onSpoken as (words: string, sends: boolean) => void;
    const { run } = this;
    return (words, sends) => {
      if (this.run === run) this.as(() => spoken(words, sends));
    };
  }
  mentions(row: Row): boolean {
    const menu = this.#now?.elements.find(({ props }) => "onChoose" in props)?.props;
    if (menu === undefined) return false;
    const { start } = menu.trigger as { readonly start: number };
    const { text } = this;
    const link = `@[${row.kind === "page" ? row.name : ""}](siyuan:${row.kind === "page" ? `id-${row.name}` : ""}) `;
    const chosen =
      row.kind === "chat"
        ? { kind: "chat", key: "chat", chat: { ...row.chat, agent: false } }
        : {
            kind: "extension",
            key: "page",
            label: row.name,
            result: { text: `${text.slice(0, start)}${link}`, caret: start + link.length },
          };
    this.as(() => (menu.onChoose as (row: unknown) => void)(chosen));
    return true;
  }
  async adds({ kind, name, afterMs }: Added): Promise<void> {
    const panel = await this.#panel("Attach", "onLibrary");
    if (panel === undefined) return;
    this.as(() => {
      picker.afterMs = afterMs;
      picker.picture = { data: pictureOf(name) };
      picker.file = { uri: `file:///picked/${name}`, name, size: name.length };
      files.set(`picked/${name}`, name);
      if (kind === "picture") (panel.onLibrary as Press)();
      else (panel.files as { onPick: Press } | undefined)?.onPick();
    });
  }
  removes(name: string): boolean {
    const now = this.#now;
    if (now === null) return false;
    const at = this.as(() => boxAttachments.of(now.chat.box)).findIndex((item) =>
      item.kind === "image" ? nameOfPicture(item.picked.image.data) === name : item.name === name,
    );
    const keys = now.elements.filter(({ props }) =>
      /^Remove /.test(String(props.accessibilityLabel)),
    );
    const key = keys[at];
    if (key === undefined) return false;
    this.as(key.props.onPress as Press);
    return true;
  }

  looksAway(hidden: boolean): void {
    this.hidden = hidden;
    if (hidden)
      this.as(() => {
        for (const { now } of this.#parts.values()) now.chat.keepAsLeft();
      });
  }
}

/** A picture in a message, by its name. */
export const picturesOf = (images: readonly ChatHostImage[]): readonly string[] =>
  images.map(({ data }) => nameOfPicture(data));
