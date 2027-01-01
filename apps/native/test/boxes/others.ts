/**
 * Random courses for the message boxes that are not a chat's: a thread's reply, the Workbench's own, an agent's job, a
 * helper's, and the New thread form of the phone. One person with one device goes from box to box, types, picks pictures
 * that come seconds later, speaks, sends, and has his line, his server or his app end in between.
 *
 * At rest every word and picture is in one place, once: in the box it was put in, as that is opened again, or where it was
 * sent. What was taken out is nowhere.
 *
 * `COURSE=<seed>` runs one and tells its story, `COURSES=<from>-<to>` those, `LESS=<step>` leaves something out.
 */
import { afterAll, beforeAll, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { files } from "../fakeFiles";
import "./own";
import { picker } from "./standIns";
import "./views";
import type { ThreadId, WorkDraftKey, WorkThreadId } from "@omp-app/contracts";
import { type ReactNode, useRef } from "react";
import type { MessageBoxState } from "../../../ui/src/chat/useMessageBox";
import { Clock, numbers } from "../pages/clock";
import { Life } from "../pages/life";
import { mine, newRuns, ownFor } from "../pages/own";
import { drawsIn, elementsIn, Part } from "../threads/hooks";
import { THREADS_CAN, World } from "../threads/world";
import { nameOfPicture, type Press, type Props } from "./page";
import { newWindows, opensIn } from "./window";

const ui = resolve(import.meta.dir, "../../../ui/src");
ownFor(`${ui}/agents/useAgentBox.ts`);
// Both apps are in this process, and each says where its boxes keep their pictures.
type Keeper = Parameters<typeof import("../../../ui/src/panels/workbench/kept").keepAttachedIn>[0];
const keepers: Keeper[] = [];
const kept = { ...(await import("../../../ui/src/panels/workbench/kept")) };
mock.module(`${ui}/panels/workbench/kept.ts`, () => ({
  ...kept,
  keepAttachedIn: (keeper: Keeper) => void keepers.push(keeper),
}));
const load = async (path: string): Promise<Record<string, unknown>> =>
  (await import(path)) as Record<string, unknown>;
const { ThreadBox } = await load("../../src/ThreadBox");
const { MessageBox: PhoneBox } = await load("../../src/MessageBox");
const { NewThreadSheet } = await load("../../src/NewThreadSheet");
const { boxAttachments } = await import("../../src/boxAttachments");
const { WorkbenchBox } = await load("../../../ui/src/panels/workbench/WorkbenchBox");
const { MessageBox: BrowserBox } = await load("../../../ui/src/chat/MessageBox");
const { keepDraftsIn } = await import("../../../ui/src/chat/drafts");
const { fakeKeeper } = await import("../../../ui/src/chat/fakeKeeper");
const { outboxOf } = await import("../../../ui/src/panels/workbench/threads");
const { threadOpened } = await import("../../../ui/src/panels/workbench/messages");
const { uploadsOf } = await import("../../../ui/src/panels/workbench/pictures");
const { agentBoxes, useAgentBox } = await import("../../../ui/src/agents/useAgentBox");

const CHAT = "chat-1" as ThreadId;
const texts = new Map<string, Map<string, string>>();
const pictureOf = (name: string): string => Buffer.from(name).toString("base64");
/** How long the browser takes to read a picture. */
let readsFor = 0;
Object.assign(globalThis, {
  createImageBitmap: async () => {
    await new Promise((there) => setTimeout(there, readsFor));
    return { width: 10, height: 10, close: () => undefined };
  },
});

interface Upload {
  readonly data: string;
}
/** A box as it is drawn. */
interface Drawn {
  readonly text: () => string;
  readonly pictures: () => readonly string[];
  readonly types: (next: string) => void;
  readonly send: Press | null;
  /** Send was pressed, and the message waits for a picture. */
  readonly waits: () => boolean;
  /** Picks a picture; null: this box takes none. */
  readonly picks: ((name: string) => void) | null;
  readonly takesOut: (at: number) => void;
  readonly speaks: ((words: string, sends: boolean) => void) | null;
}
const KINDS = ["reply", "compose", "agent", "helper", "form"] as const;
interface Place {
  readonly kind: (typeof KINDS)[number];
  readonly key: string;
}

const named = (elements: ReturnType<typeof elementsIn>, label: string): Props | undefined =>
  elements.find(({ props }) => props.accessibilityLabel === label)?.props;
const uploads = (images: readonly Upload[]): string[] =>
  images.map(({ data }) => nameOfPicture(data));

class Person extends Life<World> {
  at: Place | null = null;
  #part: Part<Drawn> | null = null;
  /** The next send of a box is refused. */
  isRefused = false;
  /** How many are being refused. */
  refuses = 0;
  /** What an agent and a helper were given. */
  readonly given: { readonly key: string; readonly text: string; readonly pictures: string[] }[] =
    [];

  constructor(
    world: World,
    readonly isPhone: boolean,
  ) {
    super(world, isPhone ? "phone" : "browser", THREADS_CAN);
  }

  protected begins(): void {
    opensIn(this.name);
    outboxOf(this.client);
  }
  protected closes(): void {
    this.#part?.leaves();
    this.#part = null;
    this.at = null;
  }
  /** The box that is there: another one each time it is gone to. */
  get drawing(): unknown {
    return this.#part;
  }
  get now(): Drawn | null {
    return this.#part?.now ?? null;
  }

  goes(at: Place | null): void {
    this.as(() => {
      const before = this.#part;
      this.at = at;
      this.#part = at === null ? null : new Part(this.#body(at), () => before?.leaves());
      if (at === null) before?.leaves();
    });
  }
  #body({ kind, key }: Place): () => Drawn {
    const send = (text: string, images: readonly Upload[]): Promise<unknown> =>
      this.#sends(kind, key, text, images);
    if (kind === "helper") return () => this.#useHelper(key);
    if (kind === "form") return () => this.#useForm();
    return this.isPhone ? () => this.#usePhone(key, send) : () => this.#useBrowser(key, send);
  }

  async #sends(
    kind: Place["kind"],
    key: string,
    text: string,
    images: readonly Upload[],
  ): Promise<unknown> {
    if (this.isRefused) {
      this.isRefused = false;
      this.refuses += 1;
      await new Promise((there) => setTimeout(there, 300));
      this.refuses -= 1;
      throw new Error("refused");
    }
    const box = key as WorkDraftKey;
    if (kind === "agent" || kind === "helper") {
      this.given.push({ key, text, pictures: uploads(images) });
      await new Promise((there) => setTimeout(there, 40));
      return undefined;
    }
    const all = images as never;
    if (kind === "reply")
      await outboxOf(this.client).send({
        kind: "message",
        thread: key.slice("reply:".length) as WorkThreadId,
        text,
        images: all,
        box,
      });
    else
      await outboxOf(this.client).send({
        kind: "thread",
        chat: CHAT,
        ...threadOpened(text, images.length),
        images: all,
        box,
      });
    return undefined;
  }

  #usePhone(key: string, send: (text: string, images: Upload[]) => Promise<unknown>): Drawn {
    const box = drawsIn(ThreadBox, {
      client: this.client,
      box: "thread",
      title: "A thread",
      label: "Message",
      placeholder: "",
      sendLabel: "Send",
      kept: key,
      sent: null,
      localFolder: undefined,
      onSend: send,
      testID: "box",
    }) as { readonly type: unknown; readonly props: Props };
    return this.#drawnOnPhone(box, key);
  }
  /** As `HelperScreen` has it. */
  #useHelper(key: string): Drawn {
    // biome-ignore lint/correctness/useHookAtTopLevel: a part's body, which `Part` runs as React does
    const { draft } = useAgentBox(key);
    // biome-ignore lint/correctness/useHookAtTopLevel: the same
    const ref = useRef(null);
    const box = {
      type: PhoneBox,
      props: {
        ref,
        client: this.client,
        kind: "agent",
        voiceKey: () => key,
        title: "A helper",
        text: draft,
        onText: (draft: string) => agentBoxes.change(key, { draft }),
        links: new Map(),
        menuOf: null,
        place: null,
        label: "Message",
        placeholder: "",
        testID: "box",
        onSend: ({ typed }: { readonly typed: string }) => {
          agentBoxes.change(key, { draft: typed });
          void agentBoxes.send(
            key,
            async (text) => void (await this.#sends("helper", key, text, [])),
          );
        },
        onSpoken: () => undefined,
      },
    };
    return this.#drawnOnPhone(box, null);
  }
  #drawnOnPhone(box: { readonly type: unknown; readonly props: Props }, key: string | null): Drawn {
    const elements = elementsIn(drawsIn(box.type, box.props) as ReactNode);
    const ref = box.props.ref as { readonly current: { text(): string } | null };
    const field = named(elements, "Message") as Props;
    const { client } = this;
    const held = () =>
      key === null ? [] : this.as(() => boxAttachments.of(kept.homeOf(key as WorkDraftKey)));
    return {
      text: () => ref.current?.text() ?? "",
      pictures: () =>
        held().flatMap((item) =>
          item.kind === "image" ? [nameOfPicture(item.picked.image.data)] : [],
        ),
      types: (next) => {
        (field.onFocus as Press)();
        (field.onChangeText as (next: string) => void)(next);
        (field.onSelectionChange as (event: unknown) => void)({
          nativeEvent: { selection: { start: next.length, end: next.length } },
        });
      },
      waits: () => false,
      send: ((key) => (key === undefined || key.disabled === true ? null : (key.onPress as Press)))(
        named(elements, "Send"),
      ),
      picks:
        key === null || client === null
          ? null
          : (name) => {
              picker.picture = { data: pictureOf(name) };
              const library = (): Props | undefined =>
                this.#part?.now === undefined ? undefined : this.#library();
              if (library() === undefined)
                (named(elements, "Attach")?.onPress as Press | undefined)?.();
              setTimeout(() => (library()?.onLibrary as Press | undefined)?.(), 1);
            },
      takesOut: (at) => {
        const remove = elements.filter(({ props }) => props.accessibilityLabel === "Remove image");
        (remove[at]?.props.onPress as Press | undefined)?.();
      },
      speaks: box.props.onSpoken as Drawn["speaks"],
      ...{ library: elements.find(({ props }) => "onLibrary" in props)?.props },
    };
  }
  #library(): Props | undefined {
    return (this.now as unknown as { readonly library?: Props } | null)?.library;
  }

  /** The New thread form of the phone: its words stand in the title and the details. */
  #useForm(): Drawn {
    const props = {
      client: this.client,
      chatId: CHAT,
      visible: true,
      onClose: () => undefined,
      onOpened: () => undefined,
    };
    const form = elementsIn(drawsIn(NewThreadSheet, props) as ReactNode).find(
      ({ type }) => (type as { readonly name?: string }).name === "Form",
    );
    const elements = elementsIn(drawsIn(form?.type, form?.props) as ReactNode);
    const [title, details] = ["Title", "Details (optional)"].map((label) =>
      named(elements, label),
    ) as [Props, Props];
    const right = elements.find(({ props }) => "right" in props)?.props.right as {
      readonly disabled: boolean;
      readonly onPress: Press;
    };
    return {
      text: () => `${title.value}|${details.value}`,
      pictures: () => [],
      types: (next) => {
        const [one = "", other = ""] = next.split("|");
        const field = one === title.value ? details : title;
        (field.onChangeText as (next: string) => void)(field === title ? one : other);
      },
      send: right.disabled ? null : right.onPress,
      waits: () => false,
      picks: null,
      takesOut: () => undefined,
      speaks: null,
    };
  }

  #useBrowser(key: string, send: (text: string, images: Upload[]) => Promise<unknown>): Drawn {
    const elements = elementsIn(
      drawsIn(WorkbenchBox, {
        client: this.client,
        kept: key,
        to: null,
        place: { kind: "workbench", chat: CHAT },
        label: "Message",
        placeholder: "",
        hint: () => null,
        menuOf: null,
        sent: null,
        onSend: (
          out: Parameters<typeof send> extends never ? never : { message: string } & Props,
        ) => send(out.message, [...uploadsOf(out.pictures as never)]),
      }) as ReactNode,
    );
    const box = elements.find(({ type }) => type === BrowserBox)?.props.box as MessageBoxState;
    return {
      text: () => box.text.now(),
      pictures: () => box.files.now().pictures.map(({ image }) => nameOfPicture(image.data)),
      types: (next) => box.text.change(next),
      send: box.typed ? () => box.send("auto") : null,
      waits: () => box.files.now().reading,
      picks: (name) => box.files.add([new File([name], name, { type: "image/png" })]),
      takesOut: (at) => box.files.removePicture(at),
      speaks: null,
    };
  }
}

const WEIGHTS: Readonly<Record<string, number>> = {
  "goes to a box": 14,
  "goes back": 4,
  types: 16,
  "picks a picture": 8,
  "takes a word out": 3,
  "takes a picture out": 2,
  empties: 1,
  speaks: 4,
  "speaks and sends": 2,
  sends: 12,
  "is refused next": 3,
  "loses the network": 4,
  "stands still": 3,
  "has a slow line": 2,
  drops: 3,
  "is started anew": 5,
  "the server is started anew": 2,
};
const LESS = process.env.LESS?.split(",") ?? [];
const NAMES = Object.keys(WEIGHTS).filter((name) => !LESS.includes(name));
const TOTAL = NAMES.reduce((sum, name) => sum + (WEIGHTS[name] ?? 0), 0);
const WAITS = [40, 200, 200, 700, 1_500, 4_000];

interface Step {
  readonly what: string;
  readonly after: number;
  readonly by: number;
  readonly also: number;
}
interface Plan {
  readonly seed: number;
  readonly isPhone: boolean;
  readonly steps: readonly Step[];
}
function planOf(seed: number): Plan {
  const number = numbers(seed);
  const isPhone = number() < 0.6;
  const steps = Array.from({ length: 5 + Math.floor(number() * 16) }, (): Step => {
    let at = number() * TOTAL;
    const what =
      NAMES.find((name) => {
        at -= WEIGHTS[name] ?? 0;
        return at < 0;
      }) ?? "types";
    const after = WAITS[Math.floor(number() * WAITS.length)] ?? 0;
    return { what, after, by: number(), also: number() };
  });
  return { seed, isPhone, steps };
}

/**
 * A word or picture: the box it was put in, and what became of it. `waits`: Send was pressed while a picture was still
 * being read, and it goes with that, if the box is still there then.
 */
interface Thing {
  readonly box: string;
  is: "in" | "sent" | "out" | "waits";
}
const NAME = /\b(?:w|pic)\d+\b/g;
const wordsIn = (text: string): string[] => text.match(NAME) ?? [];
const MARKER = /\[Image #\d+[^\]]*\]/g;

class Course {
  readonly story: string[] = [];
  readonly wrong: string[] = [];
  readonly #things = new Map<string, Thing>();
  readonly #world: World;
  readonly #person: Person;
  #places: readonly Place[] = [];
  #serial = 0;
  readonly #began: number;

  constructor(
    readonly clock: Clock,
    readonly plan: Plan,
    folder: string,
  ) {
    texts.clear();
    files.clear();
    newRuns();
    newWindows();
    keepDraftsIn({
      get: (key) => fakeKeeper(mine(texts)).get(key),
      set: (key, text) => fakeKeeper(mine(texts)).set(key, text),
      del: (key) => fakeKeeper(mine(texts)).del(key),
      update: (key, change) => fakeKeeper(mine(texts)).update(key, change),
    });
    kept.keepAttachedIn(keepers[plan.isPhone ? 0 : 1] as Keeper);
    this.#world = new World(clock, folder, 1);
    this.#began = clock.now;
    this.#person = new Person(this.#world, plan.isPhone);
  }

  #tells(what: string): void {
    this.story.push(`${String(this.clock.now - this.#began).padStart(7)} ${what}`);
  }

  async runs(): Promise<void> {
    const { clock } = this;
    const world = this.#world;
    const person = this.#person;
    await world.serves();
    const ids: string[] = [];
    for (const title of ["one", "two"]) {
      const call = { tool: "thread_open", params: { title, kind: "task", text: title } };
      await world.server?.called(world.chats.get(CHAT) as never, call as never, title);
      ids.push(...world.store.list().map(({ id }) => id));
    }
    this.#places = [
      ...[...new Set(ids)].map((id) => ({ kind: "reply" as const, key: `reply:${id}` })),
      { kind: "compose", key: `compose:${CHAT}` },
      { kind: "agent", key: "new:agent:a1" },
      ...(this.plan.isPhone
        ? [
            { kind: "helper" as const, key: `${CHAT}:helper` },
            { kind: "form" as const, key: `new:${CHAT}` },
          ]
        : []),
    ];
    person.starts();
    await clock.passes(500);
    for (const step of this.plan.steps) {
      await clock.passes(step.after);
      await this.#does(step);
      await clock.rests();
    }
    await this.#compares();
    person.ends();
    world.server?.ends();
    for (const { omp } of world.chats.values()) omp?.dies();
    await clock.passes(1_000);
    clock.clears();
    clock.reading = 0;
  }

  #puts(kind: "w" | "pic", box: string): string {
    this.#serial += 1;
    const name = `${kind}${this.#serial}`;
    const waits = this.#waits !== null && this.#waits === this.#person.drawing;
    this.#things.set(name, { box, is: waits ? "waits" : "in" });
    return name;
  }
  #become(names: readonly string[], is: Thing["is"]): void {
    for (const name of names) {
      const thing = this.#things.get(name);
      if (thing !== undefined) thing.is = is;
    }
  }

  async #does({ what, by, also }: Step): Promise<void> {
    const person = this.#person;
    const { way } = person;
    const { now, at } = person;
    switch (what) {
      case "goes to a box": {
        const next = this.#places[Math.floor(by * this.#places.length)] as Place;
        this.#tells(`goes to ${next.key}`);
        person.goes(next);
        return;
      }
      case "goes back":
        this.#tells("goes back");
        person.goes(null);
        return;
      case "types": {
        if (now === null || at === null) return;
        // A whole word right after a message is the keyboard's late correction of that (`lateCorrection.ts`).
        const since = this.clock.now - this.#sentAt;
        if (this.plan.isPhone && since < 2_000) await this.clock.passes(2_000 - since);
        const word = this.#puts("w", at.key);
        const text = now.text();
        const next =
          at.kind === "form"
            ? text.replace(by < 0.5 ? "|" : /$/, by < 0.5 ? ` ${word}|` : ` ${word}`)
            : text === "" || /\s$/.test(text)
              ? `${text}${word}`
              : `${text} ${word}`;
        this.#tells(`types ${word} in ${at.key}: ${JSON.stringify(next)}`);
        person.as(() => now.types(next));
        return;
      }
      case "picks a picture": {
        if (now?.picks == null || at === null) return;
        const name = this.#puts("pic", at.key);
        const afterMs = [100, 3_000][Math.floor(by * 2)] ?? 0;
        picker.afterMs = afterMs;
        readsFor = afterMs;
        this.#tells(`picks ${name} for ${at.key}, which takes ${afterMs} ms`);
        const { run } = person;
        person.as(() => now.picks?.(name));
        await this.clock.passes(8);
        setTimeout(() => {
          // It ended before the picture was there.
          if (person.run !== run) this.#things.delete(name);
        }, afterMs + 40);
        return;
      }
      case "takes a word out": {
        const words = wordsIn(now?.text() ?? "");
        const word = words[Math.floor(by * words.length)];
        if (now === null || word === undefined) return;
        this.#tells(`takes ${word} out`);
        this.#become([word], "out");
        person.as(() => now.types(now.text().replace(new RegExp(` ?\\b${word}\\b`), "")));
        return;
      }
      case "takes a picture out": {
        const pictures = now?.pictures() ?? [];
        const place = Math.floor(by * pictures.length);
        const name = pictures[place];
        if (now === null || name === undefined) return;
        this.#tells(`takes ${name} out`);
        this.#become([name], "out");
        person.as(() => now.takesOut(place));
        return;
      }
      case "empties": {
        const text = now?.text() ?? "";
        // A picture whose marker goes stays behind.
        if (now === null || at?.kind === "form" || text === "" || now.pictures().length > 0) return;
        this.#tells("empties the box");
        this.#become(wordsIn(text), "out");
        person.as(() => now.types(""));
        return;
      }
      case "speaks":
      case "speaks and sends": {
        if (now?.speaks == null || at === null || at.kind === "helper") return;
        const word = this.#puts("w", at.key);
        const sends = what === "speaks and sends";
        const { run } = person;
        const ms = also < 0.5 ? 300 : 4_000;
        this.#tells(`${what} ${word} in ${at.key}, in ${ms} ms`);
        const { speaks } = now;
        const drawn = person.drawing;
        setTimeout(() => {
          if (person.run !== run) {
            this.#things.delete(word);
            return;
          }
          const goes = sends && person.drawing === drawn && !person.isRefused;
          const before = goes ? this.#holds() : [];
          if (sends) this.#sentAt = this.clock.now;
          person.as(() => speaks(word, sends));
          if (goes) this.#become([...before, word], "sent");
          this.#tells(`${word} is there`);
        }, ms);
        return;
      }
      case "sends": {
        if (now?.send == null || at === null) return;
        const names = this.#holds();
        this.#tells(`sends ${JSON.stringify(now.text())}${person.isRefused ? ", refused" : ""}`);
        const isRefused = person.isRefused && at.kind !== "form";
        this.#sentAt = this.clock.now;
        person.as(now.send);
        if (!isRefused) this.#become(names, now.waits() ? "waits" : "sent");
        if (!now.waits()) return;
        this.#waits = person.drawing;
        for (const thing of this.#things.values())
          if (thing.box === at.key && thing.is === "in") thing.is = "waits";
        return;
      }
      case "is refused next":
        this.#tells("the next message is refused");
        person.isRefused = true;
        return;
      case "loses the network":
        way.off = !way.off;
        this.#tells(way.off ? "loses the network" : "has the network again");
        if (way.off) person.loses();
        return;
      case "stands still":
        way.still = !way.still;
        this.#tells(`the line ${way.still ? "stands still" : "goes on"}`);
        if (!way.still) person.goesOn();
        return;
      case "has a slow line":
        way.slow = !way.slow;
        this.#tells(`the line is ${way.slow ? "slow" : "fast"}`);
        return;
      case "drops":
        this.#tells("the line drops");
        person.line?.cut(Math.floor(by * 3), Math.floor(also * 3));
        return;
      case "is started anew":
        await this.#startsAnew(by < 0.6 ? at : null);
        return;
      case "the server is started anew":
        if (this.#world.server?.alive !== true) return;
        this.#tells("the server is started anew");
        this.#world.server.ends();
        await this.clock.passes(700);
        await this.#world.serves();
        return;
    }
  }
  #sentAt = 0;
  /** The box that waits for a picture to send what it holds. */
  #waits: unknown = null;
  async #startsAnew(at: Place | null): Promise<void> {
    // (Nothing keeps a message on its way that is refused here.)
    while (this.#person.refuses > 0) await this.clock.passes(50);
    this.#tells("is started anew");
    this.#person.ends();
    await this.clock.passes(500);
    this.#person.starts();
    await this.clock.passes(100);
    if (at !== null) this.#person.goes(at);
  }
  /** All that a message from the box on the screen takes along. */
  #holds(): string[] {
    const { now } = this.#person;
    return now === null ? [] : [...wordsIn(now.text()), ...now.pictures()];
  }

  async #compares(): Promise<void> {
    const person = this.#person;
    const { clock } = this;
    this.#tells("all comes to rest");
    Object.assign(person.way, { off: false, slow: false, still: false });
    person.goesOn();
    await clock.passes(70_000);
    if (this.#world.server?.alive !== true) await this.#world.serves();
    const isWrong = (what: string): void => {
      this.wrong.push(what);
      this.#tells(`!! ${what}`);
    };
    // Seen by the page as it is, then by one opened anew.
    for (const isAnew of [false, true]) {
      if (isAnew) await this.#startsAnew(null);
      const places = new Map<string, string[]>();
      const stands = (names: Iterable<string>, where: string): void => {
        for (const name of names) places.set(name, [...(places.get(name) ?? []), where]);
      };
      for (const place of this.#places) {
        person.goes(place);
        await clock.passes(3_000);
        const { now } = person;
        const [text, pictures] = [now?.text() ?? "", now?.pictures() ?? []];
        if (text !== "" && text !== "|") this.#tells(`${place.key} holds ${JSON.stringify(text)}`);
        stands([...wordsIn(text), ...pictures], place.key);
        const markers = text.match(MARKER)?.length ?? 0;
        if (markers !== pictures.length)
          isWrong(`${place.key} names ${markers} pictures and has ${pictures.length}`);
      }
      person.goes(null);
      await clock.passes(1_000);
      for (const { entry, thread } of this.#world.posted) {
        if (entry.by.kind !== "person") continue;
        if (entry.type !== "message" && entry.type !== "created") continue;
        const title = entry.type === "created" ? entry.title : "";
        stands(new Set(wordsIn(`${title} ${entry.text}`)), `thread ${thread}`);
        const read = await this.#pictures(thread, entry.id, entry.images ?? []);
        stands(read, `thread ${thread}`);
      }
      for (const { key, text, pictures } of person.given)
        stands([...wordsIn(text), ...pictures], `what ${key.split(":").at(-1)} got`);
      for (const [name, { box, is }] of this.#things) {
        const at = places.get(name) ?? [];
        const isIn = at[0] === box;
        const isRight =
          is === "out"
            ? at.length === 0
            : at.length === 1 && (is === "waits" || (is === "in") === isIn);
        if (isRight) continue;
        const where = at.length === 0 ? "nowhere" : `in ${at.join(" and in ")}`;
        isWrong(`${name}, ${is === "in" ? "put" : is} in ${box}, is ${where}`);
      }
      if (this.wrong.length > 0) return;
    }
  }
  /** The pictures of a message, by their names, as its thread's files have them. */
  async #pictures(
    thread: string,
    entry: string,
    images: readonly { readonly name: string }[],
  ): Promise<string[]> {
    const store = this.#world.store as unknown as {
      image(thread: string, name: string): Promise<{ readonly data: string } | null>;
    };
    void entry;
    const read = await Promise.all(images.map(({ name }) => store.image(thread, name)));
    return read.flatMap((image) => (image === null ? [] : [nameOfPicture(image.data)]));
  }
}

const clock = new Clock();
const folder = mkdtempSync(join(tmpdir(), "other-boxes-at-random-"));
let unheard: ((failure: unknown) => void) | null = null;
const hears = (failure: unknown): void => unheard?.(failure);
beforeAll(async () => {
  await clock.disk.begins(join(folder, "any"));
  process.on("unhandledRejection", hears);
  clock.begin();
});
afterAll(() => {
  process.off("unhandledRejection", hears);
  clock.end();
  clock.disk.ends();
  rmSync(folder, { recursive: true, force: true });
});

const wordsOf = (failure: unknown): string =>
  String(failure instanceof Error ? failure.stack : failure);
async function goes(plan: Plan): Promise<Course> {
  const course = new Course(clock, plan, folder);
  unheard = (failure) => void course.wrong.push(`nobody heard: ${wordsOf(failure)}`);
  await course.runs().catch((failure: unknown) => {
    course.wrong.push(`it broke: ${wordsOf(failure)}`);
  });
  return course;
}
const kindOf = ({ wrong }: Course): string => (wrong[0] ?? "").replace(/\d+/g, "N").slice(0, 90);

const seeds = (process.env.COURSE ?? process.env.COURSES ?? "41-70")
  .split(",")
  .flatMap((each: string) => {
    const [first = 1, last = first] = each.split("-").map(Number);
    return Array.from({ length: last - first + 1 }, (_, at) => first + at);
  });

test(`the other boxes, over ${seeds.length} courses`, async () => {
  const kinds = new Map<string, number[]>();
  const found: string[] = [];
  for (const seed of seeds) {
    const plan = planOf(seed);
    const course = await goes(plan);
    if (process.env.COURSE !== undefined) console.log(course.story.join("\n"));
    if (course.wrong.length === 0) continue;
    const kind = kindOf(course);
    kinds.set(kind, [...(kinds.get(kind) ?? []), seed]);
    if ((kinds.get(kind)?.length ?? 0) > 1) continue;
    // As few steps as still go wrong.
    let least = plan;
    for (let at = 0; at < least.steps.length; ) {
      const less = { ...least, steps: least.steps.filter((_, index) => index !== at) };
      if (kindOf(await goes(less)) === kind) least = less;
      else at += 1;
    }
    const last = await goes(least);
    found.push(
      `course ${seed}, ${least.isPhone ? "phone" : "browser"}\n${last.story.join("\n")}\n${last.wrong.join("\n")}`,
    );
  }
  const failed = [...kinds.values()].flat().length;
  console.log(`${failed} of ${seeds.length} courses went wrong`);
  if (failed === 0) return;
  const list = [...kinds].map(([kind, of]) => `wrong ${of.length} × ${kind} (${of.slice(0, 5)})`);
  throw new Error(`${failed} courses went wrong\n${list.join("\n")}\n\n${found.join("\n\n")}`);
}, 3_600_000);
