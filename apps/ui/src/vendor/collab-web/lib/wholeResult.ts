import type { ToolResultMessage } from "@oh-my-pi/pi-wire";
import { createContext } from "react";

/**
 * omp-app's addition: a chat's windows bring each tool's output cut to a few KB (`outputCut`), as a closed card shows
 * none of it; an opened card reads its whole result here, by its call's id (undefined: not in the chat's entries).
 * Null outside a chat: the card shows what it has.
 */
export type WholeResult = (toolCallId: string) => Promise<ToolResultMessage | undefined>;

export const WholeResultContext = createContext<WholeResult | null>(null);

/**
 * omp-app's addition: a saved entry as the file holds it, for a part a window brought cut (a reply's thinking,
 * `thinkingCut`); undefined when the chat cannot read it. Null outside a chat.
 */
export type WholeEntry = (entryId: string) => Promise<Record<string, unknown> | undefined>;

export const WholeEntryContext = createContext<WholeEntry | null>(null);
