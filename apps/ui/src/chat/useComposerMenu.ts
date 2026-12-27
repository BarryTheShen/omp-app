import type { AppClient } from "@omp-app/client";
import type { FileSearchCandidate, ThreadId } from "@omp-app/contracts";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { useEffect, useMemo, useState } from "react";
import { whenLinkQuiet } from "../linkQuiet";
import type { MenuItem } from "./ComposerMenu";
import { type ChatToMention, chatKind, mentionChat, useChatsToMention } from "./chatsToMention";
import type { ChatController } from "./controller";
import { keepFiles, keptCommands, keptFiles } from "./keptMenus";
import {
  askedAs,
  type BoxState,
  type ExtensionAnswer,
  findTrigger,
  folderMention,
  matchCommands,
  mentionText,
  offeredRows,
  replaceTrigger,
} from "./triggers";
import { useLacks } from "./useLacks";

/** How long typing pauses before an `@` mention searches the folder. */
const SEARCH_PAUSE_MS = 120;
const MAX_COMMANDS = 50;

export interface ComposerMenuState {
  /** What opened the menu: `/` for omp's commands, `@` for a file. */
  readonly kind: "command" | "file";
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly active: number;
  readonly empty: string;
  /**
   * The folder's commands were never listed on this device and are still on their way: a row picked now is the one they
   * bring. Enter sent what was typed of a command as a message while they were (2026-12-24).
   */
  readonly reading: boolean;
}

const chatItem = (chat: ChatToMention): MenuItem => ({
  key: `chat:${chat.id}`,
  kind: "chat",
  label: chat.name,
  detail: chatKind(chat),
  chat,
});

/** The `@` menu's name for a screen reader, by what is in it. */
function mentionsLabel(items: readonly MenuItem[]): string {
  const more = items.some((item) => item.kind === "extension");
  if (items.some((item) => item.kind === "chat"))
    return more ? "Chats, files and more to mention" : "Chats and files to mention";
  return more ? "Files and more to mention" : "Files to mention";
}

/** The folder's files found for a mention: where the mention starts, and what was searched. */
interface FileAnswer {
  readonly start: number;
  readonly query: string;
  readonly found: readonly FileSearchCandidate[];
}

/**
 * The `/` and `@` menu for the text and caret of the message box: omp's commands (as omp has them when it opens) or the other
 * chats, the folder's files and omp's extensions' rows (searched as the mention is typed). A mention of words with spaces (`@lecture 3`)
 * stays open while rows match and ends once nothing does (#2846). `move` steps the highlight; `pick` returns the box
 * with a row put in, or a promise of it when the row must first be found in an answer still coming (null: it is not
 * there); `dismiss` closes the menu until the caret leaves this trigger. Without a chat it offers the other chats alone
 * (`namesChats`); with `mentionsOnly` (a Workbench box, whose text is not run as a command) only `@` opens it.
 */
export function useComposerMenu(
  controller: ChatController | null,
  text: string,
  caret: number,
  /** The labels of the mentions the box already holds (`shortenMentions`): finished, never searched again. */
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
): {
  readonly menu: ComposerMenuState | null;
  readonly move: (step: 1 | -1) => void;
  readonly pick: (index: number) => BoxState | Promise<BoxState | null> | null;
  readonly dismiss: () => void;
} {
  const lacks = useLacks(controller);
  const noCommands = mentionsOnly || lacks.has("commands");
  // `taken` grows only when a row is put in, which changes the text too.
  const found = useMemo(() => {
    if (controller === null && !namesChats) return null;
    const at = findTrigger(text, caret, taken.keys());
    return (noCommands || controller === null) && at?.kind === "command" ? null : at;
  }, [controller, text, caret, taken, noCommands, namesChats]);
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
  // Leaving that mention, or going back before those words, forgets that it ended.
  if (ended !== null && !stillEnded) setEnded(null);
  const trigger = stillEnded ? null : found;
  const triggerId = trigger === null ? null : `${trigger.kind}:${trigger.start}`;
  const [dismissed, setDismissed] = useState<string | null>(null);
  // A dismissal holds while the caret stays in that trigger; a `/` typed again later opens the menu again.
  if (dismissed !== null && triggerId !== dismissed) setDismissed(null);
  const open = trigger !== null && triggerId !== dismissed;
  const [commands, setCommands] = useState<readonly ChatHostCommand[] | null>(() =>
    controller === null
      ? null
      : (keptCommands(controller.folder, controller.harness).get() ?? null),
  );
  /** This box has read omp's commands ahead of the first `/`. */
  const [read, setRead] = useState(false);
  const [files, setFiles] = useState<FileAnswer | null>(null);
  /** omp's extensions' rows (a note app's pages, say), shown after the files. */
  const [extension, setExtension] = useState<ExtensionAnswer | null>(null);
  /** The row the arrow keys went to, for what was typed then: more typed starts at the first row again. */
  const [chosen, setChosen] = useState<{ typed: string; key: string } | null>(null);

  /** The folder's commands were never listed on this device: read once the link is quiet, so the first `/` has them. */
  const [ahead, setAhead] = useState(false);
  const unlisted = commands === null && !noCommands;
  useEffect(() => {
    if (!unlisted || controller === null) return;
    return whenLinkQuiet(controller.client, () => {
      const kept = keptCommands(controller.folder, controller.harness).get();
      if (kept === undefined) setAhead(true);
      else setCommands(kept);
    });
  }, [unlisted, controller]);

  // Asked for each time a `/` opens the menu: the chat holds the list and keeps it current (a tool server's prompts come
  // seconds after the chat, a skill is added later), and one that could not be read over a dead line is read then.
  const wantsCommands = (ahead && !read) || (open && trigger.kind === "command");
  useEffect(() => {
    if (!wantsCommands || controller === null) return;
    let alive = true;
    controller
      .commands()
      .then((list) => {
        const kept = keptCommands(controller.folder, controller.harness);
        if (kept.get() !== list) kept.set(list);
        if (!alive) return;
        setCommands(list);
        setRead(true);
      })
      .catch(() => {
        if (!alive) return;
        setCommands((shown) => shown ?? []);
        setRead(true);
      });
    return () => {
      alive = false;
    };
  }, [wantsCommands, controller]);

  const mention = open && trigger.kind === "file" ? trigger : null;
  const mentionStart = mention?.start ?? null;
  const others = useChatsToMention(client, mention?.query ?? null, to, namesChats);
  /** What the folder is searched for: the mention's query without the spaces around it. */
  const fileQuery = mention === null ? null : mention.query.trim();
  useEffect(() => {
    if (fileQuery === null || mentionStart === null || controller === null) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      controller
        .searchFiles(fileQuery)
        .then((found) => {
          keepFiles(controller.folder, fileQuery, found);
          if (alive) setFiles({ start: mentionStart, query: fileQuery, found });
        })
        .catch(() => alive && setFiles({ start: mentionStart, query: fileQuery, found: [] }));
    }, SEARCH_PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [fileQuery, mentionStart, controller]);

  // Extensions are asked about words with spaces in their quoted form, as omp's terminal asks them.
  const asked = mention === null ? null : askedAs(text, caret, mention);
  const askedText = asked?.text ?? null;
  const askedCaret = asked?.caret ?? null;
  useEffect(() => {
    if (askedText === null || askedCaret === null || mentionStart === null || controller === null)
      return;
    let alive = true;
    const box = { text, caret };
    const timer = window.setTimeout(() => {
      controller.extensionCompletions(askedText, askedCaret).then(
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
      clearTimeout(timer);
    };
  }, [askedText, askedCaret, mentionStart, text, caret, controller]);

  const items = useMemo<readonly MenuItem[]>(() => {
    if (!open) return [];
    if (trigger.kind === "command")
      return matchCommands(commands ?? [], trigger.query)
        .slice(0, MAX_COMMANDS)
        .map((command) => ({
          key: `/${command.name}`,
          kind: "command" as const,
          label: `/${command.name}`,
          detail: command.description,
        }));
    // Words with spaces list only their own mention's files; a word or a name in quotes, the latest found, as before,
    // and with none found yet, those of the last bare `@` that match.
    const word = trigger.form !== "spaced";
    const own = files !== null && (word || files.start === trigger.start);
    const listed = own
      ? files.found
      : word && controller !== null
        ? keptFiles(controller.folder, trigger.query.trim())
        : [];
    const found: MenuItem[] = listed.map((candidate) => ({
      key: candidate.path,
      kind: candidate.kind,
      label: candidate.kind === "directory" ? `${candidate.path}/` : candidate.path,
    }));
    return [
      ...others.first.map(chatItem),
      ...found,
      ...offeredRows(extension, trigger.start, { text, caret }).map((row, index) => ({
        key: `extension:${index}:${row.label}`,
        kind: "extension" as const,
        label: row.label,
        detail: row.detail,
        result: row.result,
      })),
      ...others.more.map(chatItem),
    ];
  }, [
    open,
    trigger,
    commands,
    files,
    extension,
    text,
    caret,
    controller,
    others.first,
    others.more,
  ]);

  /** Every answer for this mention as typed now is in. */
  const answered =
    mention !== null &&
    others.answered &&
    (controller === null ||
      (files !== null &&
        files.start === mention.start &&
        files.query === fileQuery &&
        extension !== null &&
        extension.start === mention.start &&
        extension.box.text === text &&
        extension.box.caret === caret));
  /** Words with spaces that nothing matches: their menu is closed, and ends once every answer is in. */
  const nothingMatches = mention !== null && mention.form === "spaced" && items.length === 0;
  useEffect(() => {
    if (nothingMatches && answered && mention !== null)
      setEnded({ start: mention.start, query: mention.query });
  }, [nothingMatches, answered, mention]);

  // Rows that an answer still brings leave the highlight on the row it went to.
  const typed = `${triggerId} ${trigger?.query ?? ""}`;
  const active =
    chosen?.typed === typed
      ? Math.max(
          0,
          items.findIndex(({ key }) => key === chosen.key),
        )
      : 0;

  if (!open || nothingMatches)
    return { menu: null, move: () => undefined, pick: () => null, dismiss: () => undefined };
  const inFolder = controller !== null && files?.query !== fileQuery;
  const searching = trigger.kind === "file" && (inFolder || !others.answered);
  const menu: ComposerMenuState = {
    kind: trigger.kind,
    label: trigger.kind === "command" ? "omp's commands" : mentionsLabel(items),
    items,
    active,
    empty:
      trigger.kind === "command"
        ? commands === null
          ? "Reading omp's commands…"
          : "No command matches."
        : searching
          ? inFolder
            ? "Searching the folder…"
            : "Searching the chats…"
          : trigger.query === "" && namesChats
            ? // Chats are only found by their names, so a bare @ may have none to show.
              "Type a part of a chat's name."
            : controller === null
              ? "No chat matches."
              : namesChats
                ? "No chat or file matches."
                : "No file matches.",
    reading: trigger.kind === "command" && commands === null,
  };
  /** The box with a row put in, on the text as it is now. */
  const take = (item: MenuItem): BoxState | null => {
    if (item.chat !== undefined) return mentionChat(text, trigger, item.chat, taken);
    if (item.kind === "extension") return item.result ?? null;
    if (item.kind === "command") return replaceTrigger(text, trigger, `${item.label} `);
    // A folder's mention keeps the menu going into the folder; a file's is finished, a reference from then on.
    if (item.kind === "directory") return replaceTrigger(text, trigger, folderMention(item.label));
    const mention = mentionText(item.key);
    return { ...replaceTrigger(text, trigger, mention), mention: mention.trimEnd() };
  };
  /**
   * Words with spaces whose answer is still coming: both are asked at once, and the row is taken only if the answer
   * still has it, so a quick Enter after a sentence never puts a row from before in place of what was typed (#2846).
   */
  const takeWhenAnswered = async (item: MenuItem): Promise<BoxState | null> => {
    if (mention === null || fileQuery === null || asked === null || controller === null)
      return null;
    const start = mention.start;
    const query = fileQuery;
    const [found, rows] = await Promise.all([
      controller.searchFiles(query).catch((): readonly FileSearchCandidate[] => []),
      controller.extensionCompletions(asked.text, asked.caret),
    ]);
    setFiles({ start, query, found });
    setExtension({ start, asked, box: { text, caret }, rows });
    if (item.kind === "extension") {
      const row = rows.find((each) => each.label === item.label && each.detail === item.detail);
      return row === undefined ? null : { text: row.text, caret: row.caret };
    }
    return found.some((each) => each.path === item.key && each.kind === item.kind)
      ? take(item)
      : null;
  };
  /** The first row the commands bring for what is typed. */
  const takeWhenRead = async (): Promise<BoxState | null> => {
    const list = await controller?.commands().catch(() => undefined);
    const first = matchCommands(list ?? [], trigger.query)[0];
    return first === undefined ? null : replaceTrigger(text, trigger, `/${first.name} `);
  };
  return {
    menu,
    move: (step) => {
      const next = items[(active + step + items.length) % items.length];
      if (next !== undefined) setChosen({ typed, key: next.key });
    },
    pick: (index) => {
      if (menu.reading) return takeWhenRead();
      const item = items[index];
      if (item === undefined) return null;
      // (A chat's row fits what is typed now: its name was looked at here.)
      if (mention?.form === "spaced" && !answered && item.chat === undefined)
        return takeWhenAnswered(item);
      return take(item);
    },
    dismiss: () => setDismissed(triggerId),
  };
}
