/**
 * The `/` and `@` menu for the box's text and caret: omp's commands (read when a `/` first asks for them) or the chat
 * folder's files (searched once typing pauses, as the web app's `useComposerMenu`). A dismissed menu stays closed while
 * the caret stays in that trigger.
 */
import type { FileSearchCandidate } from "@omp-app/contracts";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { useEffect, useMemo, useState } from "react";
import { type MenuRow, menuRows, type Trigger, triggerAt } from "./boxMenu";
import type { NativeChat } from "./chat";

/** How long typing pauses before an `@` mention searches the folder. */
const SEARCH_PAUSE_MS = 120;

export interface BoxMenu {
  /** The trigger the menu is open on; null when closed. */
  readonly trigger: Trigger | null;
  readonly rows: readonly MenuRow[];
  /** Still asking: the commands, or the files for what is typed now. */
  readonly loading: boolean;
  readonly dismiss: () => void;
}

export function useBoxMenu(chat: NativeChat, text: string, caret: number): BoxMenu {
  const found = useMemo(() => triggerAt(text, caret), [text, caret]);
  const triggerId = found === null ? null : `${found.kind}:${found.start}`;
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed !== null && triggerId !== dismissed) setDismissed(null);
  const trigger = found !== null && triggerId !== dismissed ? found : null;

  const [commands, setCommands] = useState<readonly ChatHostCommand[] | null>(null);
  const [files, setFiles] = useState<{
    readonly query: string;
    readonly found: readonly FileSearchCandidate[];
  } | null>(null);

  const wantsCommands = trigger?.kind === "command" && commands === null;
  useEffect(() => {
    if (!wantsCommands) return;
    let alive = true;
    chat.commands().then(
      (list) => alive && setCommands(list),
      () => alive && setCommands([]),
    );
    return () => {
      alive = false;
    };
  }, [chat, wantsCommands]);

  const fileQuery = trigger?.kind === "file" ? trigger.query : null;
  useEffect(() => {
    if (fileQuery === null) return;
    let alive = true;
    const soon = setTimeout(() => {
      chat.searchFiles(fileQuery).then(
        (results) => alive && setFiles({ query: fileQuery, found: results }),
        () => alive && setFiles({ query: fileQuery, found: [] }),
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(soon);
    };
  }, [chat, fileQuery]);

  if (trigger === null) return { trigger: null, rows: [], loading: false, dismiss: () => {} };
  const dismiss = () => setDismissed(triggerId);
  // The files found last stay until the answer for what is typed now arrives, so the menu does not flicker.
  const rows = menuRows(trigger, commands ?? [], files?.found ?? []);
  const loading = trigger.kind === "command" ? commands === null : files?.query !== fileQuery;
  return { trigger, rows, loading, dismiss };
}
