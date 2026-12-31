/**
 * The pages of a course: a browser's Workbench and a phone's, each with its own client, line and device. What they show
 * comes from the app's own hooks and stores (`hooks.ts` runs them); what the person presses goes the way the buttons send
 * it. The browser's question card is the app's own; the phone's screen cannot run here, and its card is said again below.
 */
import "../fakeFiles";
import "../fakeReactNative";
import { type AppClient, createAppClient } from "@omp-app/client";
import {
  type ThreadId,
  type WorkDraftKey,
  type WorkThreadAnswer,
  type WorkThreadEntry,
  type WorkThreadId,
  type WorkThreadImageUpload,
  type WorkThreadQuestion,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { keepDraftsIn } from "../../../ui/src/chat/drafts";
import { fakeKeeper } from "../../../ui/src/chat/fakeKeeper";
import { afterOutage } from "../../../ui/src/follow";
import { keepLastSeenIn } from "../../../ui/src/lastSeen";
import { useAsksIn } from "../../../ui/src/panels/workbench/chatAsks";
import {
  changeKept,
  formBack,
  useKeptText,
  useKeptValue,
} from "../../../ui/src/panels/workbench/kept";
import {
  type Draft,
  type KeptDrafts,
  keptDrafts,
  NO_DRAFTS,
  withoutSent,
} from "../../../ui/src/panels/workbench/keptForms";
import { endedWithout, leftWith } from "../../../ui/src/panels/workbench/leftWords";
import { begunWith, useQuestionClocks } from "../../../ui/src/panels/workbench/questionClocks";
import type { RoundItem } from "../../../ui/src/panels/workbench/round";
import { RoundRun } from "../../../ui/src/panels/workbench/roundRun";
import { threadEdits } from "../../../ui/src/panels/workbench/threadEdits";
import {
  filtered,
  loadKeptThreads,
  outboxOf,
  preloadOpenThreads,
  setThreadKeep,
  type ThreadRead,
  threadFromMessage,
  useEveryThread,
  useRealThreadId,
  useWorkThread,
  useWorkThreadList,
} from "../../../ui/src/panels/workbench/threads";
import { useLeftWords } from "../../../ui/src/panels/workbench/useLeftWords";
import { useWaitingItems } from "../../../ui/src/panels/workbench/waitingQuestions";
import { whose } from "../pages/clock";
import { Line, type Way } from "../pages/place";
import { elementsIn, Part } from "./hooks";
import { THREADS_CAN, type World } from "./world";

const { useThread } = await import("../../src/workbench");
// By its path: the browser's own parts are not typed for the phone.
const panel: string = "../../../ui/src/panels/workbench/WorkbenchPanel";
const { AskCard } = (await import(panel)) as {
  AskCard(props: { client: AppClient; thread: WorkThreadId; entry: Ask; ask: Asked }): ReactNode;
};

/** What each device keeps beside its texts: its lists, and the threads it read. */
const lists = new Map<string, Map<string, string>>();
const reads = new Map<string, Map<string, string>>();
const texts = new Map<string, Map<string, string>>();
/** The runs of a page that are over: what one still does here is kept nowhere, as a page that ended does nothing. */
const over = new Set<string>();
const mine = (of: Map<string, Map<string, string>>): Map<string, string> => {
  const run = whose.getStore() ?? "";
  if (over.has(run)) return new Map();
  const [owner = ""] = run.split("#");
  const kept = of.get(owner) ?? new Map<string, string>();
  of.set(owner, kept);
  return kept;
};
/** The lists of the page that starts are its own device's: the module holds those of one page. */
const ownLists = (): void =>
  keepLastSeenIn({
    getItem: (key) => mine(lists).get(key) ?? null,
    setItem: (key, value) => void mine(lists).set(key, value),
    removeItem: (key) => void mine(lists).delete(key),
  });

/** Nothing is kept on any device: a course begins. */
export function newDesks(): void {
  lists.clear();
  reads.clear();
  texts.clear();
  over.clear();
  keepDraftsIn({
    get: (key) => fakeKeeper(mine(texts)).get(key),
    set: (key, text) => fakeKeeper(mine(texts)).set(key, text),
    del: (key) => fakeKeeper(mine(texts)).del(key),
    update: (key, change) => fakeKeeper(mine(texts)).update(key, change),
  });
  setThreadKeep({
    load: async (owner) => JSON.parse(mine(reads).get(owner) ?? "[]") as ThreadRead[],
    save: (owner, those) => void mine(reads).set(owner, JSON.stringify(those)),
  });
}

/** What the boxes of a device hold that the server does not have yet. */
export function unsentOn(device: string): readonly (readonly [box: string, text: string])[] {
  return [...(texts.get(device) ?? [])].flatMap(([key, raw]) => {
    const kept = raw.startsWith("{")
      ? (JSON.parse(raw) as { text?: string; unsent?: boolean })
      : {};
    return kept.unsent === true ? [[key.replace(/^work:/, ""), kept.text ?? ""] as const] : [];
  });
}

/** One question of a card, and what the person can do with it. */
export interface Field {
  readonly question: string;
  readonly draft: Draft | null;
  becomes(draft: Draft): void;
}
/** An ask as a page shows it: the questions it still asks. */
export interface Card {
  readonly open: readonly Field[];
  /** Sends what is ready; none: nothing is, or it is on its way. */
  readonly send: (() => void) | null;
}

type Ask = WorkThreadEntry & { readonly type: "question" };
interface Asked {
  readonly answers: Map<string, WorkThreadAnswer>;
  readonly sent: Set<string>;
}

/** The latest answers of an ask, and what of them its chat has. */
function askedIn(entries: readonly WorkThreadEntry[], ask: string): Asked {
  const asked: Asked = { answers: new Map(), sent: new Set() };
  for (const entry of entries) {
    if (entry.type === "answer" && entry.ask === ask)
      asked.answers.set(entry.questionId, entry.answer);
    if (entry.type === "sent" && entry.ask === ask)
      for (const id of entry.questionIds) asked.sent.add(id);
  }
  return asked;
}

function useBrowserCard(client: AppClient, thread: WorkThreadId, entry: Ask, ask: Asked): Card {
  const drawn = elementsIn(AskCard({ client, thread, entry, ask }));
  const button = drawn.find(({ key }) => key === "send-all" || key === "send-ready");
  return {
    open: drawn.flatMap(({ props }) => {
      if (props.record === undefined || props.onChange === undefined) return [];
      const { questionId } = props.record as { questionId: string };
      return [
        {
          question: questionId,
          draft: props.draft as Draft,
          becomes: props.onChange as (draft: Draft) => void,
        },
      ];
    }),
    send:
      button === undefined || button.props.disabled === true
        ? null
        : (button.props.onClick as () => void),
  };
}

/** The phone's card (`AskQuestions` in `ThreadScreen.tsx`): each question is sent by itself. */
function usePhoneCard(
  client: AppClient,
  thread: WorkThreadId,
  entry: Ask,
  { answers, sent: gone }: Asked,
  fails: (why: unknown) => void,
): Card {
  const waits = entry.questions.some(({ id }) => !answers.has(id) || endedWithout(answers.get(id)));
  const [own, setOwn] = useState<readonly string[]>([]);
  /** Its key is dimmed until the answer is with the server. */
  const going = useRef(new Set<string>());
  const isOwn = (question: string): boolean => own.includes(question);
  const [kept, keep, , change] = useKeptValue<KeptDrafts>(
    client,
    waits || own.length > 0 ? `answers:${thread}:${entry.id}` : null,
    NO_DRAFTS,
    keptDrafts,
  );
  useLeftWords(client, thread, leftWith(entry.questions, answers, kept, isOwn), change);
  const clockOf = useQuestionClocks(client);
  const open = entry.questions.filter(({ id }) => !answers.has(id));
  const ready = open.filter(({ id }) => {
    const draft = kept[id];
    return draft !== undefined && isMade(draft) && !going.current.has(id);
  });
  const waiting = entry.questions.filter(({ id }) => answers.has(id) && !gone.has(id));
  const port = client.port(WorkThreadsPort);
  return {
    open: open.map(({ id }) => ({
      question: id,
      draft: kept[id] ?? null,
      becomes: (draft) => {
        const place = { thread, ask: entry.id, question: id };
        begunWith(client, place, clockOf(place));
        keep({ ...kept, [id]: draft });
      },
    })),
    send:
      ready.length > 0
        ? () => {
            const [{ id }] = ready as [WorkThreadQuestion];
            if (going.current.has(id)) return;
            const draft = kept[id] as Draft;
            going.current.add(id);
            port
              .answer({
                id: thread,
                ask: entry.id,
                questionId: id,
                answer: answerOf(draft),
              })
              .then(() => change((now) => withoutSent(now, { [id]: draft })), fails)
              .finally(() => {
                going.current.delete(id);
                setOwn((before) => [...before, id]);
              });
          }
        : open.length > 0 && waiting.length > 0
          ? () => void port.sendAnswers({ id: thread, ask: entry.id }).catch(fails)
          : null,
  };
}
const isMade = (draft: Draft): boolean =>
  draft.skipped || draft.picked.length > 0 || (draft.typed ?? "").trim() !== "";
export const answerOf = ({ picked, typed = "", note = "", skipped }: Draft): WorkThreadAnswer =>
  skipped
    ? { picked: [], skipped: true }
    : {
        picked: [...picked],
        ...(typed.trim() === "" ? {} : { typed: typed.trim() }),
        ...(note.trim() === "" ? {} : { note: note.trim() }),
        skipped: false,
      };

interface Opened {
  readonly id: WorkThreadId;
  readonly summary: WorkThreadSummary | null;
  readonly entries: readonly WorkThreadEntry[];
  readonly box: ReturnType<typeof useKeptText>;
}
function usePhoneThread(client: AppClient, opened: WorkThreadId): Opened {
  const { summary, entries } = useThread(client, opened);
  const id = useRealThreadId(client, opened);
  return { id, summary, entries, box: useKeptText(client, `reply:${id}`) };
}
function useBrowserThread(client: AppClient, opened: WorkThreadId): Opened {
  const id = useRealThreadId(client, opened);
  const read = useWorkThread(client, id);
  // Its page shows the thread's place in the list too, and is drawn anew with that.
  useWorkThreadList(client);
  useSeen(client, id, read);
  const box = useKeptText(client, `reply:${id}`);
  return { id, summary: read?.summary ?? null, entries: read?.entries ?? [], box };
}

/** The thread a page has open. */
class View {
  readonly cards = new Map<string, Part<Card>>();
  readonly #part: Part<Opened>;
  #drawn: readonly WorkThreadEntry[] | null = null;

  constructor(
    readonly desk: Desk,
    readonly opened: WorkThreadId,
  ) {
    const { client, isPhone } = desk;
    this.#part = new Part(
      isPhone ? () => usePhoneThread(client, opened) : () => useBrowserThread(client, opened),
    );
  }

  get now() {
    return this.#part.now;
  }

  /** The cards of what it shows by now. */
  draws(): void {
    const { client, isPhone } = this.desk;
    const { id, entries } = this.now;
    if (entries === this.#drawn) return;
    this.#drawn = entries;
    for (const entry of entries) {
      if (entry.type !== "question") continue;
      const ask = askedIn(entries, entry.id);
      const body = isPhone
        ? () => usePhoneCard(client, id, entry, ask, this.desk.fails)
        : () => useBrowserCard(client, id, entry, ask);
      const card = this.cards.get(entry.id);
      if (card === undefined) this.cards.set(entry.id, new Part(body));
      else card.becomes(body);
    }
  }

  leaves(): void {
    this.#part.leaves();
    for (const card of this.cards.values()) card.leaves();
  }
}

/** A browser's page says that the thread on it is read. */
function useSeen(client: AppClient, id: WorkThreadId, read: ThreadRead | null): void {
  const heardAt = read?.summary.heardAt ?? null;
  const seenAt = read?.summary.seenAt ?? 0;
  useEffect(() => {
    if (heardAt === null || heardAt <= seenAt) return;
    const mark = (): void => {
      if (document.visibilityState === "visible")
        void client
          .port(WorkThreadsPort)
          .seen({ id, at: heardAt })
          .catch(() => undefined);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [client, id, heardAt, seenAt]);
}

/** One question after another (`QuestionRound.tsx`). */
class Rounds {
  readonly run: RoundRun;
  readonly #part: Part<unknown>;

  constructor(readonly desk: Desk) {
    this.run = new RoundRun(desk.client, (why) => desk.told.push(why));
    this.#part = new Part(() => {
      const items = useWaitingItems(desk.client, true)?.answer ?? null;
      useEffect(() => {
        if (items !== null) this.run.heard(items);
      }, [items]);
      return items;
    });
  }

  leaves(): void {
    this.#part.leaves();
    this.run.close();
  }
}

/** A page's life on its device. */
export class Desk {
  readonly way: Way = { off: false, slow: false, still: false };
  client!: AppClient;
  hidden = false;
  view: View | null = null;
  round: Rounds | null = null;
  /** What failed, in the app's words: the person was told. */
  readonly told: string[] = [];
  /** Which run of the page this is. */
  run = 0;
  #lines: Line[] = [];
  #parts: Part<unknown>[] = [];
  #stops: (() => void)[] = [];
  #list!: Part<ReturnType<typeof useWorkThreadList>>;
  #counts!: Part<ReturnType<typeof useAsksIn>>;
  #waiting!: Part<ReturnType<typeof useWaitingItems>>;

  constructor(
    readonly world: World,
    readonly name: string,
    readonly isPhone: boolean,
    /** The chat whose Workbench it shows. */
    readonly chat: ThreadId,
  ) {}

  as<T>(run: () => T): T {
    return whose.run(`${this.name}#${this.run}`, run);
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

  starts(): void {
    this.as(() => {
      ownLists();
      this.#lines = [];
      const client = createAppClient({
        url: "ws://place/ws",
        clientName: "test",
        clientVersion: "1",
        knownCapabilities: THREADS_CAN,
        webSocketFactory: () => {
          const line = new Line(this.world, this.way);
          this.#lines.push(line);
          return line;
        },
      });
      this.client = client;
      this.#list = new Part(() => {
        useEveryThread(client, true);
        return useWorkThreadList(client);
      });
      this.#counts = new Part(() => useAsksIn(client, "every"));
      this.#waiting = new Part(() => useWaitingItems(client));
      this.#parts = [this.#list, this.#counts, this.#waiting];
      void loadKeptThreads(client);
      void loadKeptThreads(client, this.chat);
      const { chat } = this;
      void preloadOpenThreads(client, chat);
      const again = (): void => void preloadOpenThreads(client, chat);
      this.#stops = [this.isPhone ? client.onOutage(again) : afterOutage(client, again)];
    });
  }

  /** What it shows was drawn. */
  draws(): void {
    if (this.view !== null) this.as(() => this.view?.draws());
  }

  get list() {
    return this.#list.now;
  }
  get counts() {
    return this.#counts.now;
  }
  get waiting(): readonly RoundItem[] | null {
    const now = this.#waiting.now;
    return now === null ? null : [...now.answer, ...now.toDo];
  }

  opens(thread: WorkThreadId): void {
    this.as(() => {
      this.round?.leaves();
      this.round = null;
      this.view?.leaves();
      this.view = new View(this, thread);
    });
  }
  goesRound(): void {
    this.as(() => {
      this.view?.leaves();
      this.view = null;
      this.round = new Rounds(this);
    });
  }
  /** Back to the list. */
  goesBack(): void {
    this.as(() => {
      this.view?.leaves();
      this.view = null;
      this.round?.leaves();
      this.round = null;
    });
  }

  /** The device ends it at once: nothing it does after this reaches the server or what it keeps. */
  ends(): void {
    over.add(`${this.name}#${this.run}`);
    this.line?.cut(0, 0);
    this.as(() => {
      for (const stop of this.#stops) stop();
      this.client.dispose();
      this.view?.leaves();
      this.round?.leaves();
      for (const part of this.#parts) part.leaves();
    });
    this.run += 1;
    this.view = null;
    this.round = null;
  }

  looksAway(hidden: boolean): void {
    this.hidden = hidden;
    if (this.isPhone) {
      if (hidden) this.as(() => this.round?.run.lookAway());
      return;
    }
    const page = document as unknown as { visibilityState: string } & EventTarget;
    page.visibilityState = hidden ? "hidden" : "visible";
    this.as(() => {
      if (hidden) this.round?.run.lookAway();
      page.dispatchEvent(new Event("visibilitychange"));
    });
  }

  /** Sends what stands in the open thread's box, as `WorkbenchBox` does. */
  sends(images: readonly WorkThreadImageUpload[]): string {
    const { view } = this;
    if (view === null) return "";
    const { id, box } = view.now;
    const [text, set, giveBack] = box;
    this.as(() => {
      set("");
      outboxOf(this.client)
        .send({ kind: "message", thread: id, text: text.trim(), images, box: `reply:${id}` })
        .catch((failure: unknown) => {
          giveBack(text);
          this.fails(failure);
        });
    });
    return text.trim();
  }

  /** Opens a thread from words, or from the New thread form (`formKind`). */
  begins(words: string, isForm: boolean): void {
    this.as(() => {
      const { client, chat } = this;
      const made = isForm ? { title: words, text: "" } : threadFromMessage(words);
      if (made === null) return;
      const box: WorkDraftKey = isForm ? `new:${chat}` : `compose:${chat}`;
      outboxOf(client)
        .send({
          kind: "thread",
          chat,
          ...made,
          images: [],
          box,
          ...(isForm ? { formKind: "task" as const } : {}),
        })
        .catch((failure: unknown) => {
          this.fails(failure);
          if (isForm) void formBack(client, box, { ...made, kind: "task" });
          else void changeKept(client, box, (held) => [words, held].filter(Boolean).join("\n\n"));
        });
    });
  }

  edits(run: (edits: ReturnType<typeof threadEdits>) => Promise<unknown>): void {
    this.as(() => void run(threadEdits(this.client)).catch(this.fails));
  }

  /** What it shows, for a page opened anew to show the same. */
  says(): Record<string, unknown> {
    const { list, shares } = this.list;
    const threads = list?.threads ?? null;
    const { view } = this;
    return {
      open: threads && filtered(threads, "Open"),
      closed: threads && filtered(threads, "Closed"),
      shares,
      counts: this.counts,
      // Answered in part, a thread keeps its place in an open page and may have another in one opened anew.
      waiting: this.waiting
        ?.map(({ key, ...item }) => [
          key,
          "type" in item ? item.type : null,
          "clock" in item ? item.clock : null,
        ])
        .sort(),
      thread: view && {
        ...view.now,
        // What was read is asked as a thread opens; an open one shows nothing of it.
        summary: view.now.summary && { ...view.now.summary, seenAt: null },
        // The first entry of a thread opened here is this page's own making, a moment earlier than the server's.
        entries: view.now.entries.map((entry) =>
          entry.type === "created" ? { ...entry, at: 0, fromMessage: true } : entry,
        ),
        box: view.now.box[0],
      },
      cards:
        view && [...view.cards].map(([ask, { now }]) => [ask, now.open.map((one) => one.question)]),
    };
  }
}
