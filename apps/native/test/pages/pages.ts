/**
 * The pages of a course: a phone's chat and a browser's, each with its own client, its own line and what its device
 * keeps, all in one process. A page can be left, brought back, ended and started anew from what it kept.
 */
import { files } from "../fakeFiles";
import "../fakeReactNative";
import { type AppClient, createAppClient } from "@omp-app/client";
import { FolderPath } from "@omp-app/contracts";
import { ChatController } from "../../../ui/src/chat/controller";
import { keepDraftsIn } from "../../../ui/src/chat/drafts";
import { fakeKeeper } from "../../../ui/src/chat/fakeKeeper";
import { LinkReopens } from "../../../ui/src/chat/reopens";
import type { ChatSnapshot, ChatStore } from "../../../ui/src/chat/store";
import { TranscriptRows } from "../../../ui/src/chat/transcriptRows";
import { keepLastSeenIn } from "../../../ui/src/lastSeen";
import type { NativeChat as Phones } from "../../src/chat";
import { whose } from "./clock";
import { HOST_CAN, Line, type Place, type Way } from "./place";

// After the stand-ins for the phone's own modules.
const { NativeChat } = await import("../../src/chat");
const { chatCache, forgetLoadedChatCache } = await import("../../src/chatCache");
const { forgetLoadedHistory } = await import("../../src/chatHistory");
const { openAgain } = await import("../../src/openAgain");
const { showsBox } = await import("../../src/boxBack");

/** What each device keeps: its texts, and a browser's kept chats. */
const texts = new Map<string, Map<string, string>>();
const databases = new Map<string, Map<string, unknown>>();
const mine = <T>(of: Map<string, Map<string, T>>): Map<string, T> => {
  const owner = whose.getStore() ?? "";
  let kept = of.get(owner);
  if (kept === undefined) {
    kept = new Map();
    of.set(owner, kept);
  }
  return kept;
};

/** An `indexedDB` with one store, as `idb-keyval` uses it. */
function database() {
  const asked = (result: unknown) => {
    const request = { result, onsuccess: null as (() => void) | null };
    queueMicrotask(() => queueMicrotask(() => request.onsuccess?.()));
    return request;
  };
  const transaction = () => {
    const kept = mine(databases);
    const done = { oncomplete: null as (() => void) | null, commit: () => undefined };
    queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => done.oncomplete?.())));
    const store = {
      transaction: done,
      get: (key: string) => asked(structuredClone(kept.get(key))),
      put: (value: unknown, key: string) => asked(void kept.set(key, structuredClone(value))),
      delete: (key: string) => asked(void kept.delete(key)),
      clear: () => asked(kept.clear()),
    };
    return { objectStore: () => store };
  };
  return { open: () => asked({ transaction }) };
}

/** The page's window, as far as a chat looks at it. */
const page = Object.assign(new EventTarget(), {
  visibilityState: "visible" as "visible" | "hidden",
  hasFocus: () => true,
  querySelector: () => null,
  documentElement: { hasAttribute: () => false },
});
const NAMES = ["document", "window", "matchMedia", "indexedDB"] as const;
const before = NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));

export function beginPages(): void {
  const frame = Object.assign(new EventTarget(), {
    location: { search: "", hash: "" },
    screen: { width: 1_440, height: 900 },
    innerWidth: 1_440,
    innerHeight: 900,
    devicePixelRatio: 2,
    matchMedia: () => ({ matches: false }),
  });
  const values = { document: page, window: Object.assign(frame, { self: frame, top: frame }) };
  const { matchMedia } = frame;
  for (const [name, value] of Object.entries({ ...values, matchMedia, indexedDB: database() }))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

export function endPages(): void {
  // The lists the last course left are no other test's: one that ran after it in the same process began with them.
  keepLastSeenIn(null);
  NAMES.forEach((name, at) => {
    const was = before[at];
    if (was === undefined) delete (globalThis as Record<string, unknown>)[name];
    else Object.defineProperty(globalThis, name, was);
  });
}

/** Nothing is kept on any device: a course begins. */
export function newDevices(): void {
  texts.clear();
  databases.clear();
  files.clear();
  forgetLoadedChatCache();
  forgetLoadedHistory();
  keepDraftsIn({
    get: (key) => fakeKeeper(mine(texts)).get(key),
    set: (key, text) => fakeKeeper(mine(texts)).set(key, text),
    del: (key) => fakeKeeper(mine(texts)).del(key),
    update: (key, change) => fakeKeeper(mine(texts)).update(key, change),
  });
}

/** What a page can be asked to do with its chat, as its buttons do. */
interface Chat {
  readonly store: ChatStore;
  send(text: string, mode?: never): Promise<void>;
  stop(): Promise<readonly { readonly text: string }[]>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  takeQueued(message: string, queue: "steering" | "followUp"): Promise<{ text: string } | null>;
  setModel(model: { provider: string; id: string; name: string }): Promise<void>;
  setThinking(level: never): Promise<void>;
  applyRole(role: never): Promise<void>;
  refreshRoles(): Promise<void>;
  runShell(run: { method: "bash"; input: string; excludeFromContext: boolean }): Promise<void>;
  rewind(entryId: string): Promise<{ readonly text: string } | null>;
  loadOlder(): Promise<void>;
  answer(id: string, answer: never): Promise<void>;
  dispose(): Promise<void>;
}

let ended = 0;

/** A page's life on its device: `keeps` says that it finds there what an earlier run of the app left. */
export abstract class Page {
  readonly way: Way = { off: false, slow: false, still: false };
  client!: AppClient;
  chat!: Chat;
  hidden = false;
  /** Words given back to its message box. */
  readonly box: string[] = [];
  /** What failed, in the app's words: the person was told. */
  readonly told: string[] = [];
  protected rowsNow = new TranscriptRows();
  #lines: Line[] = [];

  constructor(
    readonly place: Place,
    readonly name: string,
  ) {}

  /** Runs something as this page. */
  as<T>(run: () => T): T {
    return whose.run(this.name, run);
  }

  get line(): Line | undefined {
    return this.#lines.findLast(({ readyState }) => readyState === 1);
  }

  /** Its line stood still and moves again. */
  goesOn(): void {
    for (const line of this.#lines) line.goesOn();
  }

  get now(): ChatSnapshot {
    return this.chat.store.getSnapshot();
  }

  get rows() {
    return this.rowsNow.update(this.now, true);
  }

  starts(): void {
    this.as(() => {
      this.#lines = [];
      this.rowsNow = new TranscriptRows();
      this.client = createAppClient({
        url: "ws://place/ws",
        clientName: "test",
        clientVersion: "1",
        knownCapabilities: HOST_CAN,
        webSocketFactory: () => {
          const line = new Line(this.place, this.way);
          this.#lines.push(line);
          return line;
        },
      });
      this.opens();
    });
  }

  /** The device ends it at once: nothing it does after this reaches the server or what it keeps. */
  ends(): void {
    const kept = new Map(files);
    this.line?.cut(0, 0);
    ended += 1;
    whose.run(`ended ${ended}`, () => {
      const stops = this.stops();
      this.client.dispose();
      void stops.catch(() => undefined);
    });
    files.clear();
    for (const [key, text] of kept) files.set(key, text);
  }

  /** Its message box is there: what a message that did not go gives back lands in it. */
  protected takes(chat: Chat): void {
    this.chat = chat;
    chat.store.onSendDropped(({ text }) => this.box.push(text));
  }

  protected abstract opens(): void;
  protected abstract stops(): Promise<void>;
  abstract leaves(): void;
  abstract returns(): void;

  /** What the person does: a failure is told to him. */
  does(run: (chat: Chat) => Promise<unknown>): void {
    this.as(() => {
      run(this.chat).catch((failure: unknown) => {
        this.told.push(failure instanceof Error ? failure.message : String(failure));
      });
    });
  }

  sends(text: string, later: boolean): void {
    this.as(() => {
      this.chat.send(text, (later ? "followUp" : this.usual) as never).catch((failure: unknown) => {
        this.told.push(failure instanceof Error ? failure.message : String(failure));
        // Its words go back into the box.
        this.box.push(text);
      });
    });
  }

  protected abstract readonly usual: string;
}

/** A phone's chat, with what its screen does for it (`ChatScreen`). */
export class Phone extends Page {
  protected readonly usual = "steer";
  #stopAgain = (): void => undefined;
  #hidesBox = (): void => undefined;
  #run = 0;

  protected opens(): void {
    const { threadId, folder, file } = this.place;
    const target = { kind: "existing", threadId, folder, sessionFile: file.path };
    const chat = new NativeChat(this.client, target as never, this.cache);
    this.takes(chat as unknown as Chat);
    this.#hidesBox = showsBox({
      chat,
      take: ({ text }) => this.box.push(text),
      hear: () => undefined,
    });
    this.#run += 1;
    const run = this.#run;
    chat.onRefused((why) => this.#notOpen(run, why));
    this.#open(run);
  }

  protected get cache() {
    return chatCache(`https://${this.name}`);
  }

  #open(run: number): void {
    this.#stopAgain();
    (this.chat as unknown as Phones).open().then(
      () => this.does((chat) => chat.refreshRoles()),
      (why: unknown) => this.#notOpen(run, why),
    );
  }

  #notOpen(run: number, why: unknown): void {
    if (run !== this.#run) return;
    this.#stopAgain();
    this.#stopAgain = this.as(() => openAgain(this.client, why, () => this.#open(run)));
  }

  protected stops(): Promise<void> {
    this.#run += 1;
    this.#stopAgain();
    this.#hidesBox();
    return this.chat.dispose();
  }

  leaves(): void {
    this.hidden = true;
    this.as(() => (this.chat as unknown as Phones).keepAsLeft());
  }

  returns(): void {
    this.hidden = false;
  }
}

/** A phone that has kept nothing of the chat: it shows what the server has. */
export class FreshPhone extends Phone {
  protected override get cache() {
    return null as never;
  }
}

/** A browser's chat, with what its pane does for it (`useOpenedChat`). */
export class Browser extends Page {
  protected readonly usual = "auto";
  readonly #reopens = new LinkReopens();
  #stop = (): void => undefined;

  protected opens(): void {
    this.#takes(this.#controller());
  }

  #controller(): ChatController {
    const { threadId, folder, file } = this.place;
    const target = { kind: "existing", threadId, sessionFile: file.path };
    return new ChatController(this.client, target as never, FolderPath.parse(folder), "pane");
  }

  #takes(chat: ChatController): void {
    this.takes(chat as unknown as Chat);
    void chat.open().then(() => this.does((opened) => opened.refreshRoles()));
    const stopFollowing = this.#reopens.follow(chat.store);
    const stopAsks = chat.onPaneAsk((ask) => {
      if (ask.kind !== "reopen") return;
      if (!this.#reopens.take("chat")) {
        chat.notReopened();
        return;
      }
      this.as(() => {
        const { fileEntries, left } = chat.store;
        const { hasOlder } = chat.store.getSnapshot();
        this.#stop();
        void chat.dispose();
        const next = this.#controller();
        next.draft.goesOnFrom(chat.draft);
        if (left !== null || fileEntries.length > 0) next.store.takeUp(left, fileEntries, hasOlder);
        this.#takes(next);
      });
    });
    this.#stop = () => {
      stopAsks();
      stopFollowing();
    };
  }

  protected stops(): Promise<void> {
    this.#stop();
    return this.chat.dispose();
  }

  leaves(): void {
    this.hidden = true;
    page.visibilityState = "hidden";
    this.as(() => page.dispatchEvent(new Event("visibilitychange")));
  }

  returns(): void {
    this.hidden = false;
    page.visibilityState = "visible";
    this.as(() => page.dispatchEvent(new Event("visibilitychange")));
  }

  parked = false;

  /** The server counts the page among those that look at the chat. */
  get held(): boolean {
    return (this.chat as unknown as ChatController).held;
  }

  /** Another chat is shown in the pane; the page keeps this one, and may come back to it. */
  parks(): void {
    this.parked = true;
    this.as(() => void (this.chat as unknown as ChatController).park());
  }

  unparks(): void {
    this.parked = false;
    this.as(() => void (this.chat as unknown as ChatController).unpark());
  }
}
