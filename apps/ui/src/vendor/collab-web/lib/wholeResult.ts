import type { ToolResultMessage } from "@oh-my-pi/pi-wire";
import { createContext } from "react";

/**
 * omp-app's addition: a chat's windows bring each tool's output cut to a few KB (`outputCut`), as a closed card shows
 * none of it; an opened card reads its whole result here, by its call's id (undefined: not in the chat's entries).
 * Null outside a chat: the card shows what it has.
 */
export type WholeResult = (toolCallId: string) => Promise<ToolResultMessage | undefined>;

export const WholeResultContext = createContext<WholeResult | null>(null);
