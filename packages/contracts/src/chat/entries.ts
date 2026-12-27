/** What stands in a chat's file, one entry a line, each naming the one it follows: the kinds the app draws. */
import type { ChatMessage, UserContent } from "./messages";

export interface EntryBase {
  id: string;
  /** Null for the first; absent in an entry read as its row shows it (`light-entries.ts`). */
  parentId?: string | null;
  /** ISO 8601. */
  timestamp: string;
}

export interface MessageEntry extends EntryBase {
  type: "message";
  message: ChatMessage;
}

/** A program's message (`CustomMessage`), as the file has it. */
export interface CustomMessageEntry extends EntryBase {
  type: "custom_message";
  customType: string;
  content: string | UserContent[];
  details?: unknown;
  display: boolean;
}

/** A program's own record; the model is told nothing of it. */
export interface CustomEntry extends EntryBase {
  type: "custom";
  customType: string;
  data?: unknown;
}

/** The chat was summed up here: the model has the summary in place of what is before. */
export interface CompactionEntry extends EntryBase {
  type: "compaction";
  summary: string;
  shortSummary?: string;
  tokensBefore: number;
}

/** What was left behind on another branch, summed up. */
export interface BranchSummaryEntry extends EntryBase {
  type: "branch_summary";
  summary: string;
}

export interface ModelChangeEntry extends EntryBase {
  type: "model_change";
  /** `provider/model`. */
  model: string;
}

export interface ThinkingLevelChangeEntry extends EntryBase {
  type: "thinking_level_change";
  thinkingLevel?: string | null;
}

export type SessionEntry =
  | MessageEntry
  | CustomMessageEntry
  | CustomEntry
  | CompactionEntry
  | BranchSummaryEntry
  | ModelChangeEntry
  | ThinkingLevelChangeEntry;
