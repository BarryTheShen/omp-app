import type { AppClient } from "@omp-app/client";
import type { WorkDraftKey } from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatDraft } from "../../chat/drafts";
import { renumberImageMarkers } from "../../chat/imageMarkers";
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
 * The fourth is what each mention's label in the text stands for (`mentionLabels.ts`), kept with it.
 */
export function useKeptText(
  client: AppClient,
  key: WorkDraftKey | null,
): readonly [string, (text: string) => void, GiveBack, Map<string, string>] {
  const [held, setHeld] = useState<{ readonly key: WorkDraftKey | null; readonly text: string }>({
    key,
    text: "",
  });
  const draft = useRef<ChatDraft | null>(null);
  // Another box: its own text, read below (React's way of resetting state for a new prop).
  if (held.key !== key) setHeld({ key, text: "" });
  const box = useRef(held);
  box.current = held;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each box has its own
  const links = useMemo(() => new Map<string, string>(), [key]);

  useEffect(() => {
    if (key === null) return;
    const kept = ChatDraft.forWork(client, key, links);
    draft.current = kept;
    let stopFollowing: (() => void) | null = null;
    let gone = false;
    let shown = "";
    const take = (before: string, next: string): void =>
      setHeld((now) => (now.key === key && now.text === before ? { key, text: next } : now));
    const show = (next: string): void => {
      if (gone) return;
      take(shown, next);
      shown = next;
    };
    void kept.load(show).then((text) => {
      if (gone) return;
      show(text);
      stopFollowing = kept.follow(take);
    });
    return () => {
      gone = true;
      stopFollowing?.();
      kept.dispose();
      if (draft.current === kept) draft.current = null;
    };
  }, [client, key, links]);

  const set = useCallback(
    (text: string) => {
      setHeld({ key, text });
      draft.current?.change(text);
    },
    [key],
  );
  const giveBack = useCallback<GiveBack>(
    (text, pictures = 0) => {
      if (key === null) return;
      if (draft.current !== null && box.current.key === key)
        set(inFront(text, pictures, box.current.text));
      else void keepBack(client, key, text, pictures);
    },
    [client, key, set],
  );
  return [held.key === key ? held.text : "", set, giveBack, links] as const;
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

/** Puts a New thread form that did not go back where it is kept, for the next time it is opened. */
export const formBack = (
  client: AppClient,
  key: WorkDraftKey,
  form: NewThreadForm,
): Promise<void> => changeKept(client, key, (held) => withFormBack(held, form));

/** Changes what the box `key` keeps, while that box is not shown. */
export async function changeKept(
  client: AppClient,
  key: WorkDraftKey,
  change: (held: string) => string,
): Promise<void> {
  const kept = ChatDraft.forWork(client, key);
  const held = await kept.load();
  const next = change(held);
  if (next !== held) kept.change(next);
  kept.dispose();
}

const NONE: readonly never[] = [];

/** Each box's pictures, by its key, while the app runs. */
const PICTURES = new Map<WorkDraftKey, readonly unknown[]>();

/** A box's pictures, which stay with it as its text does: opening a thread and coming back finds them again. */
export function useKeptPictures<T>(
  key: WorkDraftKey,
): readonly [readonly T[], (change: (now: readonly T[]) => readonly T[]) => void] {
  const [, redraw] = useState(0);
  const change = useCallback(
    (next: (now: readonly T[]) => readonly T[]) => {
      const pictures = next((PICTURES.get(key) ?? NONE) as readonly T[]);
      if (pictures.length === 0) PICTURES.delete(key);
      else PICTURES.set(key, pictures);
      redraw((count) => count + 1);
    },
    [key],
  );
  return [(PICTURES.get(key) ?? NONE) as readonly T[], change] as const;
}

/**
 * A value kept as JSON in a Workbench box's text (a question card's answers, the New thread form): `parse` turns the
 * kept text back into one, or null when it cannot, and `fallback` is the value then and before anything was kept.
 */
export function useKeptValue<T>(
  client: AppClient,
  key: WorkDraftKey | null,
  fallback: T,
  parse: (value: unknown) => T | null,
): readonly [T, (value: T) => void, () => void] {
  const [text, setText] = useKeptText(client, key);
  let value = fallback;
  if (text !== "") {
    try {
      value = parse(JSON.parse(text)) ?? fallback;
    } catch {
      // A kept text it cannot read: the fallback, until the box changes.
    }
  }
  const set = useCallback((next: T) => setText(JSON.stringify(next)), [setText]);
  const clear = useCallback(() => setText(""), [setText]);
  return [value, set, clear] as const;
}
