import type { AppClient } from "@omp-app/client";
import type { WorkDraftKey, WorkThreadImageUpload } from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatDraft } from "../../chat/drafts";
import { markedImages, renumberImageMarkers } from "../../chat/imageMarkers";
import { withRestored } from "../../chat/restored";
import { type NewThreadForm, withFormBack } from "./keptForms";

/**
 * A Workbench box's text, kept as a chat's message box keeps its own (`ChatDraft`): in this browser at once and on the
 * server a moment later, so leaving the thread, closing the panel or reloading finds it again, and another window shows
 * what was typed there while its own box still shows the old text. `set("")` once it is sent. A key of null keeps
 * nothing (the box has no home yet). This device's copy shows at once, the server's in its place when it is another
 * one; what was typed meanwhile wins.
 *
 * The third value puts a text whose send failed back, in front of what the box holds by then: also when the box went
 * away meanwhile (another thread opened, the panel closed), when a plain `set` would lose it. With the pictures that come
 * back with it (their count), the markers of what was typed since move up behind them.
 *
 * The fourth is what each mention's label in the text stands for (`mentionLabels.ts`), kept with it. The fifth changes
 * the text from what the box holds by then, for what an answer from the server means for it: also when the box went away
 * meanwhile.
 *
 * A box that gets another name while it is shown (`renameKept`: the thread it replies in has its id now) goes on under
 * that one with what it holds.
 */
export function useKeptText(
  client: AppClient,
  key: WorkDraftKey | null,
): readonly [
  string,
  (text: string) => void,
  GiveBack,
  Map<string, string>,
  (next: (held: string) => string) => void,
] {
  const [held, setHeld] = useState<{ readonly key: WorkDraftKey | null; readonly text: string }>({
    key,
    text: "",
  });
  const draft = useRef<ChatDraft | null>(null);
  // Another box: its own text, read below (React's way of resetting state for a new prop).
  if (held.key !== key) setHeld({ key, text: goesOn(held.key, key) ? held.text : "" });
  const box = useRef(held);
  box.current = held;
  const linked = useRef({ key, links: new Map<string, string>() });
  if (linked.current.key !== key)
    linked.current = {
      key,
      links: goesOn(linked.current.key, key) ? linked.current.links : new Map(),
    };
  const { links } = linked.current;
  const before = useRef<WorkDraftKey | null>(null);
  /** The box's text since words were put in, until something is typed. */
  const put = useRef<string | null>(null);
  const changeNow = useRef<(next: (held: string) => string) => void>(() => undefined);

  useEffect(() => {
    const renamed = goesOn(before.current, key);
    before.current = key;
    if (key === null) return;
    const kept = ChatDraft.forWork(client, key, links);
    draft.current = kept;
    let stopFollowing: (() => void) | null = null;
    let gone = false;
    let shown = renamed ? box.current.text : "";
    put.current = null;
    if (shown !== "") kept.change(shown);
    SHOWN.set(key, (SHOWN.get(key) ?? 0) + 1);
    const take = (before: string, next: string): void =>
      setHeld((now) => (now.key === key && now.text === before ? { key, text: next } : now));
    const show = (next: string): void => {
      if (gone) return;
      take(shown, next);
      shown = next;
    };
    void kept.load(show).then((text) => {
      if (gone) return;
      // What was put in meanwhile is in that text too.
      take(put.current ?? shown, text);
      stopFollowing = kept.follow(take);
      boxesOf(client).set(key, changeShown);
    });
    const changeShown = (next: (held: string) => string): void => changeNow.current(next);
    return () => {
      gone = true;
      if (boxesOf(client).get(key) === changeShown) boxesOf(client).delete(key);
      stopFollowing?.();
      SHOWN.set(key, (SHOWN.get(key) ?? 1) - 1);
      // What it held is kept under its new name.
      if (homeOf(key) !== key) kept.change("");
      kept.dispose();
      if (draft.current === kept) draft.current = null;
    };
  }, [client, key, links]);

  const set = useCallback(
    (text: string) => {
      // Two changes can come before the box is drawn again: the second is made on the first.
      box.current = { key: key === null ? null : homeOf(key), text };
      put.current = null;
      setHeld(box.current);
      draft.current?.change(text);
    },
    [key],
  );
  const change = useCallback(
    (next: (held: string) => string) => {
      if (key === null) return;
      if (draft.current === null || box.current.key !== homeOf(key)) {
        void changeKept(client, homeOf(key), next);
        return;
      }
      box.current = { key: homeOf(key), text: next(box.current.text) };
      put.current = box.current.text;
      setHeld(box.current);
      draft.current.put(next, box.current.text);
    },
    [client, key],
  );
  changeNow.current = change;
  const giveBack = useCallback<GiveBack>(
    (text, pictures = 0) => change((held) => inFront(text, pictures, held)),
    [change],
  );
  return [held.key === key ? held.text : "", set, giveBack, links, change] as const;
}

/** Takes a failed send's text back, with how many pictures come back with it. */
type GiveBack = (text: string, pictures?: number) => void;

function inFront(text: string, pictures: number, held: string): string {
  return withRestored(
    [text],
    renumberImageMarkers(held, (n) => n + pictures),
  );
}

/** Puts `text` in front of what the box `key` keeps, while that box is not shown. */
export const keepBack = (
  client: AppClient,
  key: WorkDraftKey,
  text: string,
  pictures = 0,
): Promise<void> => changeKept(client, key, (held) => inFront(text, pictures, held));

/** A message that did not go, and the box it came from. */
interface ReturnedPost {
  readonly box: WorkDraftKey;
  readonly text: string;
  readonly images: readonly WorkThreadImageUpload[];
}
/** Where an app keeps what a box holds beside its text, its pictures and files: the web and the phone each their own way. */
interface AttachedKeeper {
  /** The box `from` is found under `to` from now on, what it holds first there. */
  readonly rename: (from: WorkDraftKey, to: WorkDraftKey) => void;
  /** Puts a message's pictures and files in front of what its box holds; the answer is the text that goes back there. */
  readonly giveBack: (post: ReturnedPost) => string;
}
let attached: AttachedKeeper | null = null;
export const keepAttachedIn = (keeper: AttachedKeeper): void => {
  attached = keeper;
};

/** Puts a message of an earlier run of the app, which did not go, back into its box. */
export const postBack = (client: AppClient, post: ReturnedPost): Promise<void> =>
  attached === null
    ? keepBack(client, post.box, post.text)
    : keepBack(client, post.box, attached.giveBack(post), post.images.length);

/** Puts a New thread form that did not go back where it is kept, for the next time it is opened. */
export const formBack = (
  client: AppClient,
  key: WorkDraftKey,
  form: NewThreadForm,
): Promise<void> => changeKept(client, key, (held) => withFormBack(held, form));

/** How to change the boxes that are on screen, once each has read what was kept. */
const BOXES = new WeakMap<
  AppClient,
  Map<WorkDraftKey, (change: (held: string) => string) => void>
>();
function boxesOf(client: AppClient): Map<WorkDraftKey, (change: (held: string) => string) => void> {
  const boxes = BOXES.get(client) ?? new Map();
  BOXES.set(client, boxes);
  return boxes;
}

/** The boxes being changed while they are not shown. */
const CHANGING = new WeakMap<
  AppClient,
  Map<WorkDraftKey, { readonly kept: ChatDraft; by: number }>
>();

/**
 * Changes what the box `key` keeps: in the box itself while it is on screen, as two writers of one text take turns and
 * words that came back from a question card were gone with the next message sent there; else on this device at once
 * (`ChatDraft.rewrite`). Changes
 * made at the same time share one draft: each with its own read the same text, and the last one's was all that stayed.
 * `here`: in this device's copy alone (`ChatDraft.rewriteHere`).
 */
export async function changeKept(
  client: AppClient,
  key: WorkDraftKey,
  change: (held: string) => string,
  here = false,
): Promise<void> {
  const home = homeOf(key);
  const shown = here ? undefined : boxesOf(client).get(home);
  if (shown !== undefined) {
    shown(change);
    return;
  }
  const boxes = CHANGING.get(client) ?? new Map();
  CHANGING.set(client, boxes);
  const box = boxes.get(home) ?? { kept: ChatDraft.forWork(client, home), by: 0 };
  boxes.set(home, box);
  box.by += 1;
  try {
    await (here ? box.kept.rewriteHere(change) : box.kept.rewrite(change));
  } finally {
    box.by -= 1;
    if (box.by === 0) {
      boxes.delete(home);
      box.kept.dispose();
    }
  }
}

/**
 * Reads what the box `key` keeps, while that box is not shown: `hear` gets this device's copy at once, then the app's when
 * that holds another text.
 */
export async function readKept(
  client: AppClient,
  key: WorkDraftKey,
  hear: (held: string) => void,
): Promise<void> {
  const kept = ChatDraft.forWork(client, homeOf(key));
  let heard: string | null = null;
  const tell = (held: string): void => {
    if (held === heard) return;
    heard = held;
    hear(held);
  };
  tell(await kept.load(tell));
  kept.dispose();
}

/** The boxes that have another name since, by the one they had. */
const RENAMED = new Map<WorkDraftKey, WorkDraftKey>();
/** The name the box `key` has by now. */
export const homeOf = (key: WorkDraftKey): WorkDraftKey => RENAMED.get(key) ?? key;
/** Whether the box `now` is the box `was` under its new name. */
const goesOn = (was: WorkDraftKey | null, now: WorkDraftKey | null): boolean =>
  was !== null && was !== now && homeOf(was) === now;
/** How many boxes on screen keep their text under each key. */
const SHOWN = new Map<WorkDraftKey, number>();

/**
 * The box `from` is found under `to` from now on, with its text and what is attached: the reply box of a thread that was opened
 * on its way to the server, under the id that stood in for its own. What was written in it lay under a name nothing
 * opens again.
 */
export async function renameKept(
  client: AppClient,
  from: WorkDraftKey,
  to: WorkDraftKey,
): Promise<void> {
  RENAMED.set(from, to);
  attached?.rename(from, to);
  // On screen, it takes its text along itself.
  if ((SHOWN.get(from) ?? 0) > 0) return;
  const links = new Map<string, string>();
  const old = ChatDraft.forWork(client, from, links);
  const text = await old.load();
  if (text !== "") {
    const now = ChatDraft.forWork(client, to, links);
    now.change(inFront(text, Math.max(0, ...markedImages(text)), await now.load()));
    now.dispose();
    old.change("");
  }
  old.dispose();
}

/**
 * A value kept as JSON in a Workbench box's text (a question card's answers, the New thread form): `parse` turns the
 * kept text back into one, or null when it cannot, and `fallback` is the value then and before anything was kept. The
 * fourth value changes it from what is kept by then (null: nothing is any more), also when the box went away meanwhile.
 */
export function useKeptValue<T>(
  client: AppClient,
  key: WorkDraftKey | null,
  fallback: T,
  parse: (value: unknown) => T | null,
): readonly [T, (value: T) => void, () => void, (next: (now: T) => T | null) => void] {
  const [text, setText, , , changeText] = useKeptText(client, key);
  const read = (kept: string): T => {
    if (kept === "") return fallback;
    try {
      return parse(JSON.parse(kept)) ?? fallback;
    } catch {
      // A kept text it cannot read: the fallback, until the box changes.
      return fallback;
    }
  };
  const readNow = useRef(read);
  readNow.current = read;
  const set = useCallback((next: T) => setText(JSON.stringify(next)), [setText]);
  const clear = useCallback(() => setText(""), [setText]);
  const change = useCallback(
    (next: (now: T) => T | null) =>
      changeText((kept) => {
        const now = readNow.current(kept);
        const changed = next(now);
        if (changed === now) return kept;
        return changed === null ? "" : JSON.stringify(changed);
      }),
    [changeText],
  );
  return [read(text), set, clear, change] as const;
}
