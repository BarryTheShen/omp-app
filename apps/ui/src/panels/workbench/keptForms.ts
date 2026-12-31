/**
 * What Workbench keeps of a question card and of the New thread form until they are sent (`useKeptValue`): the web app
 * and the phone keep them under the same keys, in the same form, so what was begun on one goes on on the other.
 */
import type { WorkThreadKind } from "@omp-app/contracts";

/** One question's answer as the card holds it before it goes: the choices, the written answer, the note, or a skip. */
export interface Draft {
  readonly picked: readonly string[];
  /** The written answer: Other…'s, or the whole answer when there are no choices; undefined while Other… is off. */
  readonly typed: string | undefined;
  readonly note: string | undefined;
  readonly skipped: boolean;
}

/**
 * A choice that is only "Other" ("Other…", "Other...", "Other"): the card's own Other… row is that choice, so the
 * asker's copy is not drawn a second time.
 */
export const isOtherLabel = (label: string): boolean => /^other[\s.…:]*$/i.test(label.trim());

/** A choice pressed: the one answer, Other… going off; where several may be picked, on or off. */
export function withChoice(draft: Draft, label: string, multi: boolean): Draft {
  if (!multi) return { ...draft, picked: [label], typed: undefined };
  const { picked } = draft;
  return {
    ...draft,
    picked: picked.includes(label) ? picked.filter((one) => one !== label) : [...picked, label],
  };
}

/** Other… on, with what is written in it, or off (undefined): on, it is the one answer; where several may be picked, one more. */
export const withOther = (draft: Draft, typed: string | undefined, multi: boolean): Draft => ({
  ...draft,
  picked: typed === undefined || multi ? draft.picked : [],
  typed,
});

/** A question card's answers you changed, by question id, as they are kept until sent. */
export type KeptDrafts = Readonly<Record<string, Draft>>;
export const NO_DRAFTS: KeptDrafts = {};
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === "string");
const optionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

/** Kept answers read back: only well-formed ones, so a kept text from elsewhere cannot break the card. */
export function keptDrafts(value: unknown): KeptDrafts | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const drafts: Record<string, Draft> = {};
  for (const [id, draft] of Object.entries(value)) {
    if (typeof draft !== "object" || draft === null) continue;
    const { picked, typed, note, skipped } = draft as Record<string, unknown>;
    if (!strings(picked) || !optionalString(typed) || !optionalString(note)) continue;
    if (typeof skipped !== "boolean") continue;
    drafts[id] = { picked, typed, note, skipped };
  }
  return drafts;
}

/** What is kept once the answers of `sent` are with the server: the other questions' stay; null when none is left. */
export function withoutAnswers(kept: KeptDrafts, sent: readonly string[]): KeptDrafts | null {
  const left = Object.entries(kept).filter(([question]) => !sent.includes(question));
  return left.length === 0 ? null : Object.fromEntries(left);
}

/**
 * What is kept once the answers made of `sent` are with the server: one that was written on meanwhile stays, as nobody
 * has those words yet. Null when none is left.
 */
export function withoutSent(kept: KeptDrafts, sent: KeptDrafts): KeptDrafts | null {
  const same = Object.keys(sent).filter(
    (question) => JSON.stringify(kept[question]) === JSON.stringify(sent[question]),
  );
  return withoutAnswers(kept, same);
}

/** The New thread form, as it is kept until the thread opens. */
export interface NewThreadForm {
  readonly title: string;
  readonly kind: WorkThreadKind;
  readonly text: string;
}
export const EMPTY_FORM: NewThreadForm = { title: "", kind: "new", text: "" };
const FORM_KINDS: readonly string[] = ["new", "bug", "feature", "task", "question"];

/** A kept form read back; null when it is not one. */
export function keptForm(value: unknown): NewThreadForm | null {
  if (typeof value !== "object" || value === null) return null;
  const { title, kind, text } = value as Record<string, unknown>;
  if (typeof title !== "string" || typeof text !== "string" || typeof kind !== "string")
    return null;
  if (!FORM_KINDS.includes(kind)) return null;
  return { title, kind: kind as WorkThreadKind, text };
}

/** The kept form (`held`, as it is kept) with one that did not go back in it: in its place, or below one begun since. */
export function withFormBack(held: string, back: NewThreadForm): string {
  let since: NewThreadForm | null = null;
  try {
    since = held === "" ? null : keptForm(JSON.parse(held));
  } catch {
    // Not a form: nothing to go on with.
  }
  if (since === null || (since.title.trim() === "" && since.text.trim() === ""))
    return JSON.stringify(back);
  const words = [since.text, back.title, back.text].filter((part) => part.trim() !== "");
  return JSON.stringify({ ...since, text: words.join("\n\n") });
}
