/**
 * A browser's window with the app's own middle in it: its places, the chats it draws and keeps open, and the message box
 * of the one in front, down to the field.
 */
import "./views";
import type { FolderPath, SessionFilePath, ThreadId } from "@omp-app/contracts";
import type { ReactNode } from "react";
import type { ChatController } from "../../../ui/src/chat/controller";
import type { ChatSnapshot } from "../../../ui/src/chat/store";
import type { MessageBoxState } from "../../../ui/src/chat/useMessageBox";
import type { PageHistory } from "../../../ui/src/place/placeStore";
import { drawsIn, elementsIn, Part } from "../threads/hooks";
import {
  type Added,
  nameOfPicture,
  newChatOf,
  Page,
  type Press,
  type Props,
  type Queue,
  type Row,
  type Shown,
  type Waits,
} from "./page";
import { menu, records } from "./views";
import { goes, isSeen, opensIn } from "./window";

// By names TypeScript does not follow: the web's own parts are typed for its own settings.
const views = "../../../ui/src";
const load = async (path: string): Promise<Record<string, unknown>> =>
  (await import(`${views}/${path}`)) as Record<string, unknown>;
const { Middle } = await load("place/Middle");
const { ShownChat } = await load("place/ShownChat");
const { ChatPane } = await load("chat/ChatPane");
const { Composer } = await load("chat/Composer");
const { MessageBox } = await load("chat/MessageBox");
const { BoxField } = await load("chat/BoxField");
const { QueuedMessages } = await load("chat/QueuedMessages");
const { ComposerMenu } = await load("chat/ComposerMenu");
const { RecordingBar } = await load("voice/RecordingBar");
const { PlaceStore } = (await import("../../../ui/src/place/placeStore")) as {
  PlaceStore: typeof import("../../../ui/src/place/placeStore").PlaceStore;
};
const { deliverUnsentChats } = await import("../../../ui/src/chat/deliverUnsentChats");

/** How long it takes to read a picture. */
let readsFor = 0;
Object.assign(globalThis, {
  createImageBitmap: async () => {
    await new Promise((there) => setTimeout(there, readsFor));
    return { width: 10, height: 10, close: () => undefined };
  },
});

/** What the middle answers its window (`MiddleHandle`). */
interface MiddleHandle {
  focused(): { readonly controller: ChatController } | null;
}

type Elements = ReturnType<typeof elementsIn>;
const drawn = (type: unknown, props: Props): Elements =>
  elementsIn(drawsIn(type, props) as ReactNode);
const of = (elements: Elements, type: unknown): Props | undefined =>
  elements.find((each) => each.type === type)?.props;

/** The message box of a chat that is drawn, with what the chat's screen gives it. */
interface InChat {
  readonly controller: ChatController;
  readonly pane: Elements;
  readonly composer: Elements;
  readonly box: MessageBoxState;
  readonly elements: Elements;
  readonly field: Props | undefined;
}

/** A chat the page draws: what holds its controller, and its box, made anew each time it is opened afresh. */
class Layer {
  readonly #outer: Part<Elements>;
  #inner: Part<InChat> | null = null;
  #key: string | null = null;

  constructor(props: Props) {
    this.#outer = new Part(() => this.#useChat(props));
  }
  becomes(props: Props): void {
    this.#outer.becomes(() => this.#useChat(props));
  }
  leaves(): void {
    this.#isGone = true;
    this.#outer.leaves();
    this.#beside?.part.leaves();
    this.#inner?.leaves();
    this.#inner = null;
  }
  get now(): InChat | null {
    return this.#inner?.now ?? null;
  }

  #useChat(props: Props): Elements {
    const elements = drawn(ShownChat, props);
    const at = elements.findIndex(({ type }) => type === ChatPane);
    if (at < 0) return elements;
    const key = elements.slice(0, at).findLast((each) => each.key !== null)?.key ?? "";
    // What tells of a new chat's first message stands beside its pane, for as long as it is one.
    const beside = elements
      .slice(0, at)
      .find(({ type }) => (type as { readonly name?: string }).name === "Beginning");
    const given = elements[at]?.props as Props;
    const body = (): InChat => useInChat(given);
    queueMicrotask(() => this.#tells(beside, key));
    // Once this is drawn, as a child is with it.
    const inner = this.#inner;
    if (inner !== null && key === this.#key) queueMicrotask(() => inner.becomes(body));
    else {
      this.#key = key;
      queueMicrotask(() => {
        if (this.#isGone || this.#key !== key || this.#inner !== inner) return;
        this.#inner = new Part(body, () => inner?.leaves());
      });
    }
    return elements;
  }

  #beside: { readonly part: Part<unknown>; readonly key: string } | null = null;
  #tells(beside: Elements[number] | undefined, key: string): void {
    if (this.#isGone) return;
    if (beside === undefined || (this.#beside !== null && this.#beside.key !== key)) {
      this.#beside?.part.leaves();
      this.#beside = null;
    }
    if (beside === undefined) return;
    const body = (): unknown => drawsIn(beside.type, beside.props);
    if (this.#beside === null) this.#beside = { part: new Part(body), key };
    else this.#beside.part.becomes(body);
  }
  #isGone = false;
}

/** The textarea, as far as the box asks it: its caret stays at the end of what comes in. */
const areas = new WeakMap<object, ReturnType<typeof newArea>>();
const newArea = () => ({
  value: "",
  selectionStart: 0,
  selectionEnd: 0,
  selectionDirection: "forward" as const,
  setSelectionRange(start: number, end: number) {
    this.selectionStart = Math.min(start, this.value.length);
    this.selectionEnd = Math.min(end, this.value.length);
  },
  focus: () => undefined,
  blur: () => undefined,
});

function useInChat(given: Props): InChat {
  const pane = drawn(ChatPane, given);
  const composer = drawn(Composer, of(pane, Composer) as Props);
  const props = of(composer, MessageBox) as Props;
  const box = props.box as MessageBoxState;
  const elements = drawn(MessageBox, props);
  const fieldOf = of(elements, BoxField);
  const inField = fieldOf === undefined ? [] : drawn(BoxField, fieldOf);
  const field = of(inField, "textarea");
  const ref = box.text.field as { current: unknown };
  if (field === undefined) ref.current = null;
  else {
    const area = areas.get(ref) ?? newArea();
    areas.set(ref, area);
    ref.current = area;
    const value = String(field.value);
    if (area.value !== value) {
      area.value = value;
      area.selectionStart = area.selectionEnd = value.length;
    }
  }
  return { controller: given.controller as ChatController, pane, composer, box, elements, field };
}

/** A tab's way back and forward, which its reload finds again. */
class Steps implements PageHistory {
  #entries: unknown[] = [null];
  #at = 0;
  #heard: ((event: { state: unknown }) => void) | null = null;
  readonly history: PageHistory["history"];
  constructor() {
    const steps = this;
    this.history = {
      get state() {
        return steps.#entries[steps.#at];
      },
      pushState: (state) => {
        steps.#entries = [...steps.#entries.slice(0, steps.#at + 1), structuredClone(state)];
        steps.#at += 1;
      },
      replaceState: (state) => {
        steps.#entries[steps.#at] = structuredClone(state);
      },
      go: (by = 0) => {
        const to = steps.#at + by;
        if (to < 0 || to >= steps.#entries.length) return;
        setTimeout(() => {
          steps.#at = to;
          steps.#heard?.({ state: steps.#entries[to] });
        }, 1);
      },
    };
  }
  readonly addEventListener: PageHistory["addEventListener"] = (_, heard) => {
    this.#heard = heard;
  };
  readonly removeEventListener = (): void => {
    this.#heard = null;
  };
}

const everyThing = (shown: Shown | null): string =>
  shown === null ? "" : [shown.text, ...shown.pictures, ...shown.files].join("");

export class Browser extends Page {
  #steps = new Steps();
  #tab = 0;
  #places!: InstanceType<typeof PlaceStore>;
  #middle: Part<Elements> | null = null;
  readonly #layers = new Map<string, Layer>();
  readonly #handle: { current: MiddleHandle | null } = { current: null };
  #stops: Press[] = [];

  protected begins(): void {
    opensIn(`${this.name} ${this.#tab}`);
    const { client } = this;
    const folder = this.world.work as FolderPath;
    this.#places = new PlaceStore({ folder, page: this.#steps });
    this.#stops = [this.#places.follow(), deliverUnsentChats(client, folder)];
    this.#middle = new Part(() => {
      const elements = drawn(Middle, {
        client,
        places: this.#places,
        folder,
        phone: false,
        panel: null,
        onChat: () => undefined,
        onOpenChat: () => undefined,
        onGoal: () => undefined,
        onThread: () => undefined,
        ref: this.#handle,
      });
      this.as(() => queueMicrotask(() => this.#draws(elements)));
      return elements;
    });
  }

  /** The chats the middle draws now, each for as long as it does. */
  #draws(elements: Elements): void {
    if (this.#middle === null) return;
    const shown = elements.filter(({ type }) => type === ShownChat);
    const ids = new Set(shown.map(({ props }) => (props.chat as { readonly id: string }).id));
    for (const [id, layer] of this.#layers)
      if (!ids.has(id)) {
        this.#layers.delete(id);
        layer.leaves();
      }
    for (const { props } of shown) {
      const { id } = props.chat as { readonly id: string };
      const layer = this.#layers.get(id);
      if (layer === undefined) this.#layers.set(id, new Layer(props));
      else layer.becomes(props);
    }
  }

  protected closes(): void {
    for (const stop of this.#stops) stop();
    this.#middle?.leaves();
    this.#middle = null;
    for (const layer of this.#layers.values()) layer.leaves();
    this.#layers.clear();
  }

  /** Nothing of a page that goes is told that it does. */
  protected override letsGo(): void {}

  /** Its tab is loaded again, or (`isNewTab`) closed and another one opened. */
  override goesAway(isNewTab: boolean): void {
    if (this.line !== undefined) this.as(goes);
    this.ends();
    if (!isNewTab) return;
    this.#tab += 1;
    this.#steps = new Steps();
  }

  get #now(): InChat | null {
    const controller = this.#handle.current?.focused()?.controller;
    if (controller === undefined) return null;
    for (const { now } of this.#layers.values()) if (now?.controller === controller) return now;
    return null;
  }
  get chatId(): ThreadId | null {
    return this.#now?.controller.threadId ?? null;
  }
  get isNew(): boolean {
    const now = this.#now;
    return now?.controller.isNew === true && !now.controller.store.hasMessages;
  }
  get snapshot(): ChatSnapshot | null {
    return this.#now?.controller.store.getSnapshot() ?? null;
  }
  get links(): ReadonlyMap<string, string> {
    return this.#now?.box.text.links ?? new Map();
  }
  get text(): string {
    return this.#now?.box.text.now() ?? "";
  }
  get box(): Shown | null {
    const now = this.#now;
    if (now === null) return null;
    const { pictures, files } = now.box.files.now();
    return {
      of:
        this.isNew || now.controller.threadId === null ? newChatOf(this) : now.controller.threadId,
      text: this.text,
      pictures: pictures.map(({ image }) => nameOfPicture(image.data)),
      files: files.map(({ name }) => name),
    };
  }

  opens(id: string | null): void {
    this.as(() => {
      // Its bar stands in one box: the others have their field.
      records(false);
      if (id === null) {
        this.#places.go({ place: { kind: "new" } });
        return;
      }
      const chat = this.world.chats.get(id);
      const file = (chat?.isThere === true ? chat.file.path : null) as SessionFilePath | null;
      const folder = this.world.work as FolderPath;
      this.#places.go({ place: { kind: "chat", id: id as ThreadId, file, folder } });
    });
  }

  /** A recording has its bar in the field's place. */
  override get canType(): boolean {
    return super.canType && this.#now?.field !== undefined;
  }
  types(next: string, caret: number): void {
    const now = this.#now;
    const area = now?.box.text.field.current as ReturnType<typeof newArea> | null | undefined;
    if (now?.field === undefined || area == null) return;
    const { onChange } = now.field;
    this.as(() => {
      // The browser has it in the field first, and tells of it then.
      const target = { ...area, value: next, selectionStart: caret, selectionEnd: caret };
      Object.assign(area, { value: next, selectionStart: caret, selectionEnd: caret });
      (onChange as (event: unknown) => void)({ target, nativeEvent: {} });
    });
  }
  #has(at: "composer" | "elements", label: string): Props | undefined {
    const sendKey = this.#now?.composer.find(({ type }) => type === MessageBox)?.props.sendKey;
    const all = [...elementsIn(sendKey), ...(this.#now?.[at] ?? [])];
    // A key in a tooltip is what the tooltip's trigger draws.
    const inside = all.flatMap(({ props }) => elementsIn(props.render));
    return [...all, ...inside].find(({ props }) => props["aria-label"] === label)?.props;
  }
  sends(): boolean {
    return this.#sendsAs("auto");
  }
  #sendsAs(mode: "auto" | "followUp"): boolean {
    const now = this.#now;
    if (now === null || !now.box.typed || this.snapshot?.phase === "ended") return false;
    this.as(() => now.box.send(mode));
    // One that has to wait (its file is on its way, or its chat still starts) is in the box until then.
    return everyThing(this.box) === "";
  }
  sendsLater(): (() => boolean) | null {
    return this.snapshot?.working === true ? () => this.#sendsAs("followUp") : null;
  }
  get isWaiting(): boolean {
    const now = this.#now;
    // The words of a side question stay until it is taken.
    const isAside = this.text.startsWith("/btw");
    return now !== null && (isAside || now.box.files.busy || this.snapshot?.phase !== "live");
  }
  get isUploading(): boolean {
    return this.#now?.box.files.busy === true;
  }
  stops(): boolean {
    const key = this.#has("composer", "Stop");
    if (key === undefined) return false;
    this.as(key.onClick as Press);
    return true;
  }
  pauses(): boolean {
    const given = of(this.#now?.composer ?? [], MessageBox);
    const pause = given?.pause as { readonly onPress: Press } | undefined;
    if (pause === undefined) return false;
    this.as(pause.onPress);
    return true;
  }
  takesBack({ message, queue }: Waits): void {
    const rows = of(this.#now?.composer ?? [], QueuedMessages);
    if (rows === undefined) return;
    this.as(() => (rows.onTakeBack as (message: string, queue: Queue) => void)(message, queue));
  }
  edits(entry: string): void {
    const list = this.#now?.pane.find(({ props }) => "actions" in props)?.props;
    const actions = list?.actions as { onEdit(entry: string): void } | undefined;
    this.as(() => actions?.onEdit(entry));
  }
  async quick(sends: boolean): Promise<((prompt: string) => void) | null> {
    const now = this.#now;
    const props = now?.composer.find(({ type }) => type === MessageBox)?.props;
    if (now == null || props === undefined) return null;
    const { onSend } = props.quick as { onSend(prompt: string): void };
    return (prompt) => this.as(() => (sends ? onSend(prompt) : now.box.text.insert(prompt)));
  }
  speaks(): (words: string, sends: boolean) => void {
    const { run } = this;
    this.as(() => records(true));
    return (words, sends) => {
      if (this.run !== run) return;
      this.as(() => {
        const bar = of(this.#now?.elements ?? [], RecordingBar);
        (bar?.onText as ((words: string, sends: boolean) => void) | undefined)?.(words, sends);
        records(false);
      });
    };
  }
  mentions(row: Row): boolean {
    const props = of(this.#now?.elements ?? [], ComposerMenu);
    if (props === undefined) return false;
    const [name, address] =
      row.kind === "page"
        ? [row.name, `siyuan:id-${row.name}`]
        : [row.chat.name, `omp-chat:${row.chat.id}`];
    menu.row = { link: `@[${name}](${address})` };
    this.as(() => (props.onPick as (at: number) => void)(0));
    return true;
  }
  async adds({ kind, name, afterMs }: Added): Promise<void> {
    const now = this.#now;
    if (now === null) return;
    readsFor = afterMs;
    const type = kind === "picture" ? "image/png" : "text/plain";
    this.as(() => now.box.files.add([new File([name], name, { type })]));
  }
  removes(name: string): boolean {
    const now = this.#now;
    if (now === null) return false;
    const { files } = now.box;
    const at = files.pictures.findIndex(({ image }) => nameOfPicture(image.data) === name);
    const file = files.files.find((each) => each.name === name);
    this.as(() => {
      if (at >= 0) files.removePicture(at);
      else if (file !== undefined) files.removeFile(file);
    });
    return at >= 0 || file !== undefined;
  }

  looksAway(hidden: boolean): void {
    this.hidden = hidden;
    this.as(() => isSeen(!hidden));
  }
}
