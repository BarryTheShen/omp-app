import { createContext, useEffect, useRef, useState } from "react";
import type { ToolResultLike } from "../tool-render/types";

/**
 * omp-app's addition: a chat's windows bring each part as its closed row shows it (`lightEntry` in
 * `@omp-app/contracts`): a step without its output and with long arguments cut (`outputCut`, `argsCut`), a reply without
 * its thinking (`thinkingCut`), a long notice as its start (`contentCut`). An opened part reads the rest here.
 */

/** Reads a step by its call's id, as the chat's file holds it; undefined for a part the file does not have (yet). */
export interface ReadStep {
  readonly args: (toolCallId: string) => Promise<unknown>;
  readonly result: (toolCallId: string) => Promise<ToolResultLike | undefined>;
}

/** Null outside a chat: a card shows what it has. */
export const WholeStepContext = createContext<ReadStep | null>(null);

/** A saved entry as the file holds it (a reply's thinking, a notice); undefined when the chat cannot read it. */
export type ReadEntry = (entryId: string) => Promise<Record<string, unknown> | undefined>;

export const WholeEntryContext = createContext<ReadEntry | null>(null);

/** Where a reply's cut thinking is in the file: its entry, and its place among the reply's parts. */
export interface ThinkingFrom {
  readonly entryId: string;
  readonly part: number;
}

/**
 * A block's place among its reply's parts: a reply drawn in several rows holds only some of them in each, and says of
 * each which it is (`part`).
 */
export function partOf(block: object, at: number): number {
  const { part } = block as { readonly part?: unknown };
  return typeof part === "number" ? part : at;
}

/** Where a reply's block came from, when its thinking came cut (`at`: its place among the parts shown). */
export function thinkingFrom(
  block: object,
  entryId: string | undefined,
  at: number,
): ThinkingFrom | undefined {
  const { thinkingCut } = block as { readonly thinkingCut?: unknown };
  if (entryId === undefined || thinkingCut !== true) return undefined;
  return { entryId, part: partOf(block, at) };
}

/** A reply's thinking as the file holds it, for `useWhole`. */
export const readThinking =
  (read: ReadEntry, from: ThinkingFrom) => async (): Promise<string | undefined> => {
    const message = (await read(from.entryId))?.message as { readonly content?: unknown } | undefined;
    const part = Array.isArray(message?.content)
      ? (message.content[from.part] as { readonly thinking?: unknown } | undefined)
      : undefined;
    return typeof part?.thinking === "string" ? part.thinking : undefined;
  };

/** A notice's text and details, of a saved `custom_message` or a `custom` message. */
export interface NoticeParts {
  readonly content: unknown;
  readonly details: unknown;
}

/** A notice as the file holds it, for `useWhole`. */
export const readNotice =
  (read: ReadEntry, entryId: string) => async (): Promise<NoticeParts | undefined> => {
    const entry = await read(entryId);
    if (entry === undefined) return undefined;
    const from = (entry.type === "message" ? entry.message : entry) as Partial<NoticeParts>;
    return { content: from.content, details: from.details };
  };

/**
 * A part that may have come cut (`cut`), as it is to be shown: read whole once it is opened, or as it was before a cut
 * copy took its place (a step seen live stays as it was when the file's own copy replaces it). `state` is "reading" while
 * only the cut copy is there and "failed" when the read did not go through (`retry` asks again). `key` tells the parts
 * apart in a list that draws another row in the same view.
 */
export function useWhole<T>(
  key: string,
  given: T,
  cut: boolean,
  open: boolean,
  read: (() => Promise<T | undefined>) | null,
): { readonly value: T; readonly state: "whole" | "reading" | "failed"; readonly retry: () => void } {
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly whole?: T;
    readonly failed?: true;
  }>({ key });
  const known = answer.key === key ? answer : undefined;
  const seen = useRef<{ readonly key: string; readonly value: T } | null>(null);
  if (!cut) seen.current = { key, value: given };
  const before = seen.current?.key === key ? seen.current.value : undefined;
  const whole = cut ? (known?.whole ?? before) : given;
  const failed = known?.failed === true;
  const wanted = open && cut && whole === undefined && !failed && read !== null;
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const end = (value: T | undefined): void => {
      if (live) setAnswer(value === undefined ? { key, failed: true } : { key, whole: value });
    };
    reader.current?.().then(end, () => end(undefined));
    return () => {
      live = false;
    };
  }, [wanted, key]);
  // Closed and opened again, a part whose read failed is read again.
  useEffect(() => {
    if (!open && failed) setAnswer({ key });
  }, [open, failed, key]);
  return {
    value: whole ?? given,
    state:
      !cut || whole !== undefined || read === null ? "whole" : failed ? "failed" : "reading",
    retry: () => setAnswer({ key }),
  };
}
