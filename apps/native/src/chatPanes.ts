/**
 * The chats open on the screen, in the order they stand side by side: which is in front (the one touched last, which the
 * side panel, Settings and the notifications go by), and each one's share of the width. The phone has one of them. A
 * chat is open in one window at most, as on the web: opened again, it comes to the front.
 */
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import type { ChatTarget } from "./chat";
import { CHATS_MOST } from "./layout";

/** A chat as its screen opens it: `key` stays while a new chat gets its id, so the screen is not opened again. */
export interface OpenedChat {
  readonly key: string;
  readonly target: ChatTarget;
  readonly threadId: ThreadId | null;
}

export interface ChatPane extends OpenedChat {
  /** Its part of the width, against the other chats' parts. */
  readonly share: number;
  /** Its folder, once the server named it for a chat opened without one (`folderOf`). */
  readonly folder?: FolderPath;
  /** Something was said in it: a new chat no more. */
  readonly isBegun?: true;
}

/** The folder a chat is of; null while it is not known. */
export const folderOf = ({ folder, target }: ChatPane): FolderPath | null =>
  folder ?? target.folder;

export interface ChatPanes {
  /** From the left to the right. */
  readonly panes: readonly ChatPane[];
  /** Their keys, the one in front first, then as they were in front before. */
  readonly recent: readonly string[];
}

export const NO_CHATS: ChatPanes = { panes: [], recent: [] };

export type PanesAction =
  /** Opens a chat in the front window, in the place of the chat there. */
  | { readonly type: "open"; readonly chat: OpenedChat }
  /** Opens a chat in a window of its own, at the right of the one in front. */
  | { readonly type: "beside"; readonly chat: OpenedChat }
  | { readonly type: "front"; readonly key: string }
  | { readonly type: "close"; readonly key: string }
  /** `chat` takes the place of the one at `key`, wherever it stands. */
  | { readonly type: "replace"; readonly key: string; readonly chat: OpenedChat }
  /** The chat is gone from the server: its window closes, or shows `next` when it is the only one. */
  | { readonly type: "gone"; readonly key: string; readonly next: OpenedChat | null }
  /** The server gave the chat its id, or a new one. */
  | { readonly type: "named"; readonly key: string; readonly threadId: ThreadId }
  /** Something was said in a new chat. */
  | { readonly type: "begun"; readonly key: string }
  /** The server named the chat's folder. */
  | { readonly type: "folder"; readonly key: string; readonly folder: FolderPath }
  /** The widths the chats on the screen have now, after a line between two was dragged. */
  | { readonly type: "widths"; readonly widths: ReadonlyMap<string, number> }
  | { readonly type: "restore"; readonly panes: ChatPanes };

export const frontPane = (state: ChatPanes): ChatPane | null =>
  state.panes.find((pane) => pane.key === state.recent[0]) ?? null;

/** The window that shows this chat, if one does. */
const windowOf = (state: ChatPanes, chat: OpenedChat): ChatPane | undefined =>
  state.panes.find(
    (pane) => pane.key === chat.key || (chat.threadId !== null && pane.threadId === chat.threadId),
  );

function toFront(state: ChatPanes, key: string): ChatPanes {
  if (state.recent[0] === key || !state.panes.some((pane) => pane.key === key)) return state;
  return { ...state, recent: [key, ...state.recent.filter((each) => each !== key)] };
}

function without(state: ChatPanes, key: string): ChatPanes {
  if (!state.panes.some((pane) => pane.key === key)) return state;
  return {
    panes: state.panes.filter((pane) => pane.key !== key),
    recent: state.recent.filter((each) => each !== key),
  };
}

function replaced(state: ChatPanes, key: string, chat: OpenedChat): ChatPanes {
  return {
    panes: state.panes.map((pane) => (pane.key === key ? { ...chat, share: pane.share } : pane)),
    recent: state.recent.map((each) => (each === key ? chat.key : each)),
  };
}

export function chatPanes(state: ChatPanes, action: PanesAction): ChatPanes {
  switch (action.type) {
    case "open": {
      const open = windowOf(state, action.chat);
      if (open !== undefined) return toFront(state, open.key);
      const front = frontPane(state);
      if (front === null)
        return { panes: [{ ...action.chat, share: 1 }], recent: [action.chat.key] };
      return replaced(state, front.key, action.chat);
    }
    case "beside": {
      const open = windowOf(state, action.chat);
      if (open !== undefined) return toFront(state, open.key);
      const front = frontPane(state);
      if (front === null) return chatPanes(state, { type: "open", chat: action.chat });
      // As many as go side by side are open already: the one longest not in front gives its place.
      const oldest = state.recent.at(-1);
      const room =
        state.panes.length >= CHATS_MOST && oldest !== undefined ? without(state, oldest) : state;
      const share = room.panes.reduce((sum, pane) => sum + pane.share, 0) / room.panes.length;
      const at = room.panes.findIndex((pane) => pane.key === front.key) + 1;
      return {
        panes: [...room.panes.slice(0, at), { ...action.chat, share }, ...room.panes.slice(at)],
        recent: [action.chat.key, ...room.recent],
      };
    }
    case "front":
      return toFront(state, action.key);
    case "close":
      return without(state, action.key);
    case "replace":
      return state.panes.some((pane) => pane.key === action.key)
        ? replaced(state, action.key, action.chat)
        : state;
    case "gone": {
      if (state.panes.length > 1) return without(state, action.key);
      return action.next === null
        ? state
        : chatPanes(state, { type: "replace", key: action.key, chat: action.next });
    }
    case "named": {
      const pane = state.panes.find((each) => each.key === action.key);
      if (pane === undefined || pane.threadId === action.threadId) return state;
      return {
        ...state,
        panes: state.panes.map((each) =>
          each === pane ? { ...pane, threadId: action.threadId } : each,
        ),
      };
    }
    case "begun":
      return {
        ...state,
        panes: state.panes.map((pane) =>
          pane.key === action.key ? { ...pane, isBegun: true } : pane,
        ),
      };
    case "folder":
      return {
        ...state,
        panes: state.panes.map((pane) =>
          pane.key === action.key ? { ...pane, folder: action.folder } : pane,
        ),
      };
    case "widths": {
      // The chats on the screen share among themselves what they had together; one that does not fit now keeps its part.
      const shown = state.panes.filter((pane) => action.widths.has(pane.key));
      const together = shown.reduce((sum, pane) => sum + pane.share, 0);
      const room = shown.reduce((sum, pane) => sum + (action.widths.get(pane.key) ?? 0), 0);
      if (room <= 0) return state;
      return {
        ...state,
        panes: state.panes.map((pane) => {
          const width = action.widths.get(pane.key);
          return width === undefined ? pane : { ...pane, share: (together * width) / room };
        }),
      };
    }
    case "restore":
      return action.panes;
  }
}

/** The `count` chats that show, in the order they stand: the one in front, and those in front most recently before it. */
export function shownPanes(state: ChatPanes, count: number): readonly ChatPane[] {
  const keys = new Set(state.recent.slice(0, Math.max(1, count)));
  return state.panes.filter((pane) => keys.has(pane.key));
}

/** The names new chats keep their text under until they have an id (`ChatTarget`'s `home`): the phone's one first. */
const NEW_CHAT_HOMES = ["phone", "phone-2", "phone-3", "phone-4"] as const;

/**
 * The name for a new chat's text that no other open new chat uses; `instead` is the window the chat takes over. One that
 * was begun uses none any more: beside it, words typed in a new chat went under the second name, and once the begun one
 * was closed New chat's box came without them.
 */
export function freeHome(state: ChatPanes, instead: string | null): string {
  const taken = new Set(
    state.panes.flatMap((pane) =>
      pane.target.kind === "new" && pane.isBegun !== true && pane.key !== instead
        ? [pane.target.home ?? NEW_CHAT_HOMES[0]]
        : [],
    ),
  );
  return NEW_CHAT_HOMES.find((home) => !taken.has(home)) ?? NEW_CHAT_HOMES[0];
}

/** An open chat as the device keeps it for the next start. */
export interface KeptChat {
  readonly threadId: ThreadId;
  readonly folder: FolderPath | null;
  readonly share: number;
  /** The name its box is kept under (`freeHome`), of a new chat nothing was said in: it is opened as one again. */
  readonly home?: string;
}

export interface KeptChats {
  readonly chats: readonly KeptChat[];
  /** The chats' ids, the one in front first. */
  readonly recent: readonly ThreadId[];
}

/** What is kept of the open chats; null while the one in front has no id yet (what was kept before stays then). */
export function keptOf(state: ChatPanes): KeptChats | null {
  if (frontPane(state)?.threadId == null) return null;
  const ids = new Map(state.panes.map((pane) => [pane.key, pane.threadId]));
  return {
    chats: state.panes.flatMap((pane) =>
      pane.threadId === null
        ? []
        : [
            {
              threadId: pane.threadId,
              folder: folderOf(pane),
              share: pane.share,
              ...(pane.target.kind === "new" && pane.isBegun !== true
                ? { home: pane.target.home ?? NEW_CHAT_HOMES[0] }
                : {}),
            },
          ],
    ),
    recent: state.recent.flatMap((key) => ids.get(key) ?? []),
  };
}

/**
 * A kept chat that neither the list nor the running chats have, as it was kept: one of another folder than the list's,
 * or older than the newest the list holds (`full`), whose omp has ended. Null for one the list would show: it is gone.
 */
export function keptUnlisted(
  kept: KeptChat,
  list: { readonly folder: FolderPath | null; readonly full: boolean },
): OpenedChat | null {
  const { folder } = kept;
  if (folder === null || (folder === list.folder && !list.full)) return null;
  return asKept(kept, folder);
}

/**
 * A kept chat that is in no list, in this folder. A new chat that nothing was said in is a new chat still: opened as any
 * other, what was typed in it stood in no New chat's box after the next one was shown, or came back there once it was sent.
 */
export function asKept({ threadId, home }: KeptChat, folder: FolderPath): OpenedChat {
  const target: ChatTarget =
    home === undefined
      ? { kind: "existing", threadId, folder }
      : { kind: "new", folder, home, threadId };
  return { key: threadId, target, threadId };
}

/**
 * A kept chat that a list has, opened as `chat`. A new chat's first message may have got there with the app ended before
 * it heard of that: what was typed next is still under the new chat's name, and goes along (`ChatDraft.leaveNewChatKey`).
 */
export function asListed(kept: KeptChat, chat: OpenedChat): OpenedChat {
  const { folder } = chat.target;
  return kept.home === undefined || folder === null
    ? chat
    : { ...chat, target: asKept(kept, folder).target };
}

/**
 * The chats kept at the last run, opened again: `find` gives each as the server has it now, or null while it does not
 * (deleted meanwhile, or running and not listed yet). `whole` says that every one of them is there.
 */
export function restored(
  kept: KeptChats,
  find: (chat: KeptChat) => OpenedChat | null,
): { readonly panes: ChatPanes; readonly whole: boolean } {
  const found = kept.chats.flatMap((chat) => {
    const opened = find(chat);
    return opened === null ? [] : [{ ...opened, share: chat.share }];
  });
  const keys = new Map(found.map((pane) => [pane.threadId, pane.key]));
  const recent = kept.recent.flatMap((id) => keys.get(id) ?? []);
  return {
    panes: {
      panes: found,
      recent: [...recent, ...found.map(({ key }) => key).filter((key) => !recent.includes(key))],
    },
    whole: found.length === kept.chats.length,
  };
}
