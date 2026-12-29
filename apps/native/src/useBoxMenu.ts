/**
 * The `/` and `@` menu for the box's text and caret, as the web app's `useComposerMenu`: omp's commands (as omp has
 * them when a `/` opens it), or for a mention the other chats, the chat folder's files and then omp's extensions' rows (a
 * note app's pages, say), all asked once typing pauses. A mention of words with spaces (`@lecture 3`) stays open while
 * rows match and ends once nothing does. A dismissed menu stays closed while the caret stays in that trigger. Without a
 * chat it offers the other chats alone (`namesChats`); with `mentionsOnly` (a Workbench box, whose text is not run as a
 * command) only `@` opens it.
 */
import type { AppClient } from "@omp-app/client";
import type { FileSearchCandidate, ThreadId } from "@omp-app/contracts";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { useEffect, useMemo, useState } from "react";
import { useChatsToMention } from "../../ui/src/chat/chatsToMention";
import { keepFiles, keptCommands, keptFiles } from "../../ui/src/chat/keptMenus";
import { askedAs, type ExtensionAnswer, offeredRows } from "../../ui/src/chat/triggers";
import { useLacks } from "../../ui/src/chat/useLacks";
import { whenLinkQuiet } from "../../ui/src/linkQuiet";
import { type MenuRow, menuRows, type Trigger, triggerAt } from "./boxMenu";
import type { NativeChat } from "./chat";

/** How long typing pauses before an `@` mention searches the folder and asks the extensions. */
const SEARCH_PAUSE_MS = 120;

export interface BoxMenu {
  /** The trigger the menu is open on; null when closed. */
  readonly trigger: Trigger | null;
  readonly rows: readonly MenuRow[];
  /** Still asking: the commands, or the files for what is typed now. */
  readonly loading: boolean;
  readonly dismiss: () => void;
}

const CLOSED: BoxMenu = { trigger: null, rows: [], loading: false, dismiss: () => {} };

export function useBoxMenu(
  chat: NativeChat | null,
  text: string,
  caret: number,
  /** The labels of the mentions the box holds already (`shortenMentions`): finished, never searched again. */
  taken: ReadonlyMap<string, string>,
  {
    client,
    mentionsOnly,
    to,
    namesChats,
  }: {
    readonly client: AppClient;
    readonly mentionsOnly: boolean;
    /** The chat that gets the message: `@` does not offer it. */
    readonly to: ThreadId | null;
    readonly namesChats: boolean;
  },
): BoxMenu {
  const lacks = useLacks(chat);
  const noCommands = mentionsOnly || lacks.has("commands");
  const found = useMemo(() => {
    if (chat === null && !namesChats) return null;
    const at = triggerAt(text, caret, taken.keys());
    return (noCommands || chat === null) && at?.kind === "command" ? null : at;
  }, [chat, text, caret, taken, noCommands, namesChats]);
  /** A mention of words whose answers found nothing: closed, and not searched, while more is typed after those words. */
  const [ended, setEnded] = useState<{ readonly start: number; readonly query: string } | null>(
    null,
  );
  const spaced = found?.kind === "file" && found.form === "spaced" ? found : null;
  const stillEnded =
    ended !== null &&
    spaced !== null &&
    spaced.start === ended.start &&
    spaced.query.startsWith(ended.query);
  if (ended !== null && !stillEnded) setEnded(null);
  const live = stillEnded ? null : found;
  const triggerId = live === null ? null : `${live.kind}:${live.start}`;
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed !== null && triggerId !== dismissed) setDismissed(null);
  const trigger = live !== null && triggerId !== dismissed ? live : null;

  const folder = chat?.folder ?? null;
  const harness = chat?.harness;
  const [commands, setCommands] = useState<readonly ChatHostCommand[] | null>(() =>
    folder === null ? null : (keptCommands(folder, harness).get() ?? null),
  );
  /** This box has read omp's commands ahead of the first `/`. */
  const [read, setRead] = useState(false);
  const [files, setFiles] = useState<{
    readonly start: number;
    readonly query: string;
    readonly found: readonly FileSearchCandidate[];
  } | null>(null);
  const [extension, setExtension] = useState<ExtensionAnswer | null>(null);

  /** The folder's commands were never listed on this phone: read once the link is quiet, so the first `/` has them. */
  const [ahead, setAhead] = useState(false);
  const unlisted = commands === null && !noCommands;
  useEffect(() => {
    if (!unlisted || chat === null) return;
    return whenLinkQuiet(chat.client, () => {
      const kept = folder === null ? undefined : keptCommands(folder, harness).get();
      if (kept === undefined) setAhead(true);
      else setCommands(kept);
    });
  }, [unlisted, chat, folder, harness]);

  // Asked for each time a `/` opens the menu: the chat holds the list and keeps it current (a tool server's prompts come
  // seconds after the chat, a skill is added later), and one that could not be read over a dead line is read then.
  const wantsCommands = (ahead && !read) || trigger?.kind === "command";
  useEffect(() => {
    if (!wantsCommands || chat === null) return;
    let alive = true;
    chat
      .commands()
      .then((list) => {
        const kept = folder === null ? null : keptCommands(folder, harness);
        if (kept?.get() !== list) kept?.set(list);
        if (alive) setCommands(list);
      })
      .catch(() => alive && setCommands((shown) => shown ?? []))
      .finally(() => alive && setRead(true));
    return () => {
      alive = false;
    };
  }, [chat, folder, harness, wantsCommands]);

  const mention = trigger?.kind === "file" ? trigger : null;
  const mentionStart = mention?.start ?? null;
  const others = useChatsToMention(client, mention?.query ?? null, to, namesChats);
  /** What the folder is searched for: the mention's query without the spaces around it. */
  const fileQuery = mention === null ? null : mention.query.trim();
  useEffect(() => {
    if (fileQuery === null || mentionStart === null || chat === null) return;
    let alive = true;
    const soon = setTimeout(() => {
      chat.searchFiles(fileQuery).then(
        (results) => {
          if (folder !== null) keepFiles(folder, fileQuery, results);
          if (alive) setFiles({ start: mentionStart, query: fileQuery, found: results });
        },
        () => alive && setFiles({ start: mentionStart, query: fileQuery, found: [] }),
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(soon);
    };
  }, [chat, folder, fileQuery, mentionStart]);

  // Extensions are asked about words with spaces in their quoted form, as omp's terminal asks them.
  const asked = mention === null ? null : askedAs(text, caret, mention);
  const askedText = asked?.text ?? null;
  const askedCaret = asked?.caret ?? null;
  useEffect(() => {
    if (askedText === null || askedCaret === null || mentionStart === null || chat === null) return;
    let alive = true;
    const box = { text, caret };
    const soon = setTimeout(() => {
      chat.extensionCompletions(askedText, askedCaret).then(
        (rows) =>
          alive &&
          setExtension({
            start: mentionStart,
            asked: { text: askedText, caret: askedCaret },
            box,
            rows,
          }),
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(soon);
    };
  }, [chat, askedText, askedCaret, mentionStart, text, caret]);

  // Words with spaces list only their own mention's files; a word or a name in quotes, the latest found, and with none
  // found yet, those of the last bare `@` that match.
  const word = mention !== null && mention.form !== "spaced";
  const ownFiles =
    mention === null
      ? []
      : files !== null && (word || files.start === mention.start)
        ? files.found
        : word && folder !== null
          ? keptFiles(folder, mention.query.trim())
          : [];
  const rows =
    trigger === null
      ? []
      : menuRows(
          trigger,
          commands ?? [],
          ownFiles,
          offeredRows(extension, trigger.start, { text, caret }),
          others,
        );
  /** Every answer for this mention as typed now is in. */
  const answered =
    mention !== null &&
    others.answered &&
    (chat === null ||
      (files !== null &&
        files.start === mention.start &&
        files.query === fileQuery &&
        extension !== null &&
        extension.start === mention.start &&
        extension.box.text === text &&
        extension.box.caret === caret));
  const nothingMatches = mention !== null && mention.form === "spaced" && rows.length === 0;
  useEffect(() => {
    if (nothingMatches && answered && mention !== null)
      setEnded({ start: mention.start, query: mention.query });
  }, [nothingMatches, answered, mention]);

  if (trigger === null || nothingMatches) return CLOSED;
  const loading =
    trigger.kind === "command"
      ? commands === null
      : chat === null
        ? !others.answered
        : files?.query !== fileQuery;
  return { trigger, rows, loading, dismiss: () => setDismissed(triggerId) };
}
