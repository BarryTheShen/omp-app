import type { Draft } from "../btw/QuestionCard";

/**
 * What Workbench keeps as JSON in a box's text (`useKeptValue`), read back: only what is well formed, since it may come
 * from another device and another version of the app.
 */

/** A question card's answers you changed, by question id, as they are kept until sent. */
export type KeptDrafts = Readonly<Record<string, Draft>>;
export const NO_DRAFTS: KeptDrafts = {};
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === "string");
const optionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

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

/** The New thread form, as it is kept until the thread opens. */
export interface NewThreadForm {
  readonly title: string;
  readonly kind: "new" | "bug" | "feature" | "task" | "question";
  readonly text: string;
}
export const EMPTY_FORM: NewThreadForm = { title: "", kind: "new", text: "" };
const FORM_KINDS: readonly string[] = ["new", "bug", "feature", "task", "question"];

export function keptForm(value: unknown): NewThreadForm | null {
  if (typeof value !== "object" || value === null) return null;
  const { title, kind, text } = value as Record<string, unknown>;
  if (typeof title !== "string" || typeof text !== "string" || typeof kind !== "string")
    return null;
  if (!FORM_KINDS.includes(kind)) return null;
  return { title, kind: kind as NewThreadForm["kind"], text };
}
