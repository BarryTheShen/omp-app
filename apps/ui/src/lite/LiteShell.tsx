import type { AppClient } from "@omp-app/client";
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { cn } from "cn";
import { Check, ChevronDown, Moon, SquareArrowOutUpRight, SquarePen, Sun } from "lucide-react";
import {
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { HelperView } from "../agents/HelperView";
import { ConnectionBanner } from "../ConnectionBanner";
import { ChatPane } from "../chat/ChatPane";
import { useChatTitle } from "../chat/chatTitle";
import type { ChatController, ChatTarget, PaneAsk } from "../chat/controller";
import { deliverUnsentChats } from "../chat/deliverUnsentChats";
import { ChatDraft } from "../chat/drafts";
import { firstPromptOf } from "../chat/firstPrompts";
import { newChatsOn, useNewChatsOn } from "../chat/newChatsOn";
import { useFolder } from "../folders/useFolder";
import { watchLink } from "../linkCheck";
import { watchStuckLink } from "../linkRescue";
import { LinkEngine, LinkPlace } from "../links/LinkEngine";
import { followAppLook } from "../look/sync";
import { useThreadNames } from "../panels/workbench/threadNames";
import { useChatThreadList } from "../panels/workbench/threads";
import { useOpenedChat } from "../place/useOpenedChat";
import { titleOf } from "../sidebar/title";
import { type ChatList, useChatList } from "../sidebar/useChatList";
import {
  LITE_APP,
  setLiteTheme,
  setLiteThemeMode,
  useLiteTheme,
  useShownTheme,
  useSystemThemes,
} from "../theme/theme";
import { THEMES } from "../theme/themes";
import {
  ChatLinkContext,
  FileLinkContext,
  ThreadLinkContext,
} from "../vendor/collab-web/components/transcript/Markdown";
import { ThreadNamesContext } from "../vendor/collab-web/components/transcript/threadNames";
import { OpenImageContext } from "../vendor/collab-web/tool-render/parts";
import type { ToolResultImage } from "../vendor/collab-web/tool-render/types";
import { bindChat, embed, useEmbed } from "./embed";
import { applyHostLook, BROWSER_CHECKS, hostLook } from "./hostLook";
import { ImageDialog } from "./ImageDialog";
import { LiteContext } from "./LiteContext";
import {
  desktopAppLink,
  type FullAppPlace,
  fullAppAddress,
  fullAppPlace,
  keepFullAppPlace,
  liteChat,
  liteChoices,
  withEmbedChoices,
} from "./lite";
import { type FolderChat, switcherChats } from "./switcher";

/** The header's buttons: a finger's size on a phone's width and on a tablet, the full app's small size otherwise. */
const HEADER_BUTTON = "size-9 shrink-0 text-t2 max-sm:size-11 tablet:size-11";
/** The header's icons, at the framing app's text size (#2845): 16 px at the app's own 14. */
const HEADER_ICON = "size-[calc(var(--host-text-size,14px)*8/7)]";

/** The chat shown: `key` tells one opening from the next, as a new chat has no id until its first message. */
interface Shown {
  readonly key: string;
  readonly target: ChatTarget;
  /** The chat the page's address named at load (`?chat=`), as against one the person chose. */
  readonly askedAtLoad?: true;
}

/** On what the person's new chats run on; the view has no choice of its own for it. */
function newChat(client: AppClient, folder: FolderPath): Shown {
  const harness = newChatsOn(client).runs(undefined);
  return {
    key: crypto.randomUUID(),
    target: { kind: "new", folder, ...(harness === undefined ? {} : { harness }) },
  };
}

/**
 * What a new chat's text and message on its way are kept under until it has an id: one name for all of a folder's, as on
 * the phone. Each load of the page is a new chat here, and under a name of its own nothing found them again: typed text
 * was gone after a reload, and a message whose chat was still opening stayed behind for good (until 2026-12-24).
 */
const newChatName = (folder: FolderPath): string => `lite:${folder}`;

/** The folder's chats, newest first: the ones whose first reply runs now (omp has not saved them yet), then the saved. */
function folderChats(list: ChatList): readonly FolderChat[] {
  const starting = list.starting.map(
    (chat): FolderChat => ({
      id: chat.id,
      title: firstPromptOf(chat.id) ?? "New chat",
      target: { kind: "existing", threadId: chat.id, sessionFile: null },
    }),
  );
  const saved = list.sessions.map(
    (session): FolderChat => ({
      id: session.id,
      title: titleOf(session),
      target: { kind: "existing", threadId: session.id, sessionFile: session.sessionFile },
    }),
  );
  return [...starting, ...saved];
}

/**
 * The lite view (#2843, `/lite`): one chat and its message box, for another app's side panel, such as a notes app's
 * dock. The app's own server, chats and sign-in; none of its frame: no chat list, dashboard, side panels, palette,
 * inbox, tours or settings. The header names the chat and switches to one of the folder's recent chats, starts a new
 * chat, and opens the chat in the full app. Its chats run in the folder the full app chose. Tool cards start folded, as
 * in the full app's chat.
 */
export function LiteShell({
  client,
  launchFolder,
}: {
  readonly client: AppClient;
  readonly launchFolder: FolderPath;
}): ReactNode {
  const { folder } = useFolder(client, launchFolder);
  // What a new chat runs on, which a browser that shows the view for the first time has yet to hear. A chat that is there
  // already (the address names it) does not wait for that: the view would be blank until the answer.
  const ready = useNewChatsOn(client).known || liteChat(window.location.search) !== null;
  // The framing app's greeting, suggestions and placeholder (#2845), from the address, then from what it sends.
  const { settings } = useEmbed();
  const choices = useMemo(
    () => withEmbedChoices(liteChoices(window.location.search), settings),
    [settings],
  );
  // The look and mode the page that frames the panel sends (`lite/embed.ts`, started in `main.tsx`); the look from the
  // address until it sends one. Under a theme chosen in the lite view, only the look's font and size.
  const own = useLiteTheme();
  useEffect(() => {
    const look =
      settings.look === undefined
        ? window.location.search
        : new URLSearchParams(settings.look).toString();
    applyHostLook(hostLook(look, BROWSER_CHECKS), undefined, own === null);
  }, [settings, own]);
  useEffect(() => {
    if (settings.theme !== undefined)
      setLiteThemeMode(settings.theme === "system" ? null : settings.theme);
  }, [settings]);
  // A link that stopped answering shows as such and is opened again (#2789), as in the full app.
  useEffect(() => watchLink(client), [client]);
  useEffect(() => watchStuckLink(client), [client]);
  useEffect(() => deliverUnsentChats(client, launchFolder), [client, launchFolder]);
  // "Match omp app" in the theme menu follows the look kept on the server for every device (#144).
  useEffect(() => followAppLook(client), [client]);
  return (
    <div data-app-root="true" className="flex h-full min-w-0 flex-col bg-panel">
      <ConnectionBanner client={client} />
      <LiteContext value={choices}>
        {ready && (
          <ChatLinkContext value={openNamedChat}>
            <LiteChats key={folder} client={client} folder={folder} />
          </ChatLinkContext>
        )}
      </LiteContext>
    </div>
  );
}

/** The chat shown, from the folder's chats. */
function LiteChats({
  client,
  folder,
}: {
  readonly client: AppClient;
  readonly folder: FolderPath;
}): ReactNode {
  const list = useChatList(client, folder);
  // The chat the host asked for at load (`?chat=`), else a new one.
  const [shown, setShown] = useState<Shown>(() => {
    const asked = liteChat(window.location.search);
    return asked === null
      ? newChat(client, folder)
      : {
          key: crypto.randomUUID(),
          target: { kind: "existing", threadId: asked, sessionFile: null },
          askedAtLoad: true,
        };
  });
  // The chat left stays open a while, as a window's does, so going back to it shows it at once; a new chat left empty is
  // closed.
  const opened = useOpenedChat(
    client,
    shown.key,
    { target: shown.target, folder, box: newChatName(folder) },
    {
      onAsk: (ask) => {
        // A helper opens over the chat (`LiteChat`).
        if (ask.kind !== "new-chat") return;
        // Text typed in the chat this one replaces is the new chat's, under the key its box reads (`ChatDraft.forNewChat`).
        if (ask.draft !== undefined)
          ChatDraft.forNewChat(client, newChatName(folder)).change(ask.draft);
        setShown(newChat(client, folder));
      },
      // The chat the address named at load, if the server no longer has it (a chat nobody wrote in is stopped and forgotten
      // after a while), is replaced by a new one with nothing said. Its first open only: any other failure, and any
      // later open, keeps Try again and New chat.
      firstOpen: { newChatIfGone: shown.askedAtLoad === true },
      pane: () => document,
    },
  );
  if (opened === null) return null;
  const { controller } = opened;
  return (
    <LiteChat
      key={`${shown.key}:${opened.times}`}
      controller={controller}
      existing={shown.target.kind === "existing"}
      chats={folderChats(list)}
      onNew={() => {
        // A new chat with nothing in it is the new chat already.
        if (shown.target.kind === "new" && controller.threadId === null) return;
        setShown(newChat(client, folder));
      }}
      onOpen={(chat) => {
        if (chat.id !== controller.threadId)
          setShown({ key: crypto.randomUUID(), target: chat.target });
      }}
    />
  );
}

function LiteChat({
  controller,
  existing,
  chats,
  onNew,
  onOpen,
}: {
  readonly controller: ChatController;
  /** The chat was opened as one that exists, by its id: its address names it from the start. */
  readonly existing: boolean;
  readonly chats: readonly FolderChat[];
  readonly onNew: () => void;
  readonly onOpen: (chat: FolderChat) => void;
}): ReactNode {
  const snapshot = useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot);
  const title = useChatTitle(controller, snapshot.entries);
  const threadId = controller.threadId;
  const { showsMessage } = controller.store;
  const begins = !existing && showsMessage;
  /**
   * Another chat comes in this one's place. With a first message on its way, the next new chat's box starts empty. (Not
   * as the message shows: one that omp refuses comes back to the box of a chat that no list has.)
   */
  const leave = (): void => {
    if (begins) controller.draft.leaveNewChatKey();
  };
  /**
   * New chat pressed while this one's first message waits for the chat to open: the next one comes once it has, as both
   * are kept under one name until then (`newChatName`). The press did nothing.
   */
  const [newWanted, setNewWanted] = useState(false);
  useEffect(() => {
    if (!newWanted || threadId === null) return;
    if (begins) controller.draft.leaveNewChatKey();
    onNew();
  }, [newWanted, threadId, begins, controller, onNew]);
  const [switching, setSwitching] = useState(false);
  const [query, setQuery] = useState("");
  const listed = switcherChats(chats, query);
  // A result image opens over the view: a side panel has no room beside the chat, and its frame usually may not open a
  // window (the full app opens it beside the chat). A reply's file links: the app's link engine, over the view too.
  const [image, setImage] = useState<ToolResultImage | null>(null);
  /** The chat's helper shown over it, and the way back into its box. */
  const [helper, setHelper] = useState<Extract<PaneAsk, { kind: "helper" }> | null>(null);
  useEffect(
    () => controller.onPaneAsk((ask) => (ask.kind === "helper" ? setHelper(ask) : undefined)),
    [controller],
  );
  const pane = useRef<HTMLDivElement | null>(null);
  const backToChat = (): void => {
    setHelper(null);
    requestAnimationFrame(() => pane.current?.querySelector("textarea")?.focus());
  };
  // The framing page's tools go to the chat shown here, and to no other (`lite/embed.ts`).
  useEffect(() => (embed === null ? undefined : bindChat(embed, controller)), [controller]);
  // This page's address names the chat shown (`?chat=`), so loading the page again (the update's Reload, a reload of
  // the frame) opens it, not the chat the host's address named when it built the panel. A new chat with nothing in it
  // yet is named by none: loading again starts a new chat.
  const named = threadId !== null && (existing || showsMessage) ? threadId : null;
  useEffect(() => {
    const address = new URL(window.location.href);
    if (address.searchParams.get("chat") === named) return;
    if (named === null) address.searchParams.delete("chat");
    else address.searchParams.set("chat", named);
    window.history.replaceState(window.history.state, "", address);
  }, [named]);
  return (
    <LinkEngine client={controller.client}>
      {/* One line in the framing app's muted colour and text size (#2845): the chat's name, New chat, the full app. */}
      <header className="flex h-11 shrink-0 items-center gap-1 px-1 text-t2">
        <h1 className="flex min-w-0 flex-1">
          <Popover
            open={switching}
            onOpenChange={(open) => {
              setSwitching(open);
              if (!open) setQuery("");
            }}
          >
            <PopoverTrigger
              title="Recent chats"
              className="flex min-h-9 max-w-full min-w-0 items-center gap-1 rounded-lg px-2 text-[length:var(--host-text-size,0.875rem)] font-medium text-t2 outline-none hover:bg-l1 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-l2 max-sm:min-h-11 tablet:min-h-11"
            >
              <span className="truncate">{title}</span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-t3" />
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 max-w-[calc(100vw-1rem)] p-0">
              <Command shouldFilter={false}>
                <CommandInput
                  aria-label="Find a chat"
                  placeholder="Find a chat"
                  value={query}
                  onValueChange={setQuery}
                />
                <CommandList>
                  <CommandEmpty>
                    {chats.length === 0
                      ? "No chats in this folder yet."
                      : `No chat's title has "${query.trim()}".`}
                  </CommandEmpty>
                  {listed.length > 0 && (
                    <CommandGroup heading={query.trim() === "" ? "Recent chats" : "Found"}>
                      {listed.map((chat) => (
                        <CommandItem
                          key={chat.id}
                          value={chat.id}
                          onSelect={() => {
                            setSwitching(false);
                            setQuery("");
                            leave();
                            onOpen(chat);
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                          {chat.id === threadId && <Check aria-label="Shown now" />}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </h1>
        <Button
          variant="ghost"
          size="icon"
          className={HEADER_BUTTON}
          aria-label="New chat"
          title="New chat"
          onClick={() => {
            if (threadId === null && showsMessage) setNewWanted(true);
            else {
              leave();
              onNew();
            }
          }}
        >
          <SquarePen className={HEADER_ICON} />
        </Button>
        <ThemeMenu />
        <FullApp threadId={threadId} />
      </header>
      <LinkPlace folder={controller.folder} back="Chat">
        <HostFileLinks>
          <OpenImageContext value={setImage}>
            <NamedThreads client={controller.client} chat={threadId}>
              <div className="relative flex min-h-0 flex-1 flex-col">
                <div
                  ref={pane}
                  className={cn("flex min-h-0 flex-1 flex-col", helper !== null && "invisible")}
                  inert={helper !== null}
                >
                  <ChatPane controller={controller} />
                </div>
                {helper !== null && (
                  <HelperView
                    key={helper.id}
                    client={controller.client}
                    controller={controller}
                    id={helper.id}
                    file={helper.file}
                    onChat={backToChat}
                  />
                )}
              </div>
            </NamedThreads>
          </OpenImageContext>
        </HostFileLinks>
      </LinkPlace>
      <ImageDialog image={image} onClose={() => setImage(null)} />
    </LinkEngine>
  );
}

/**
 * In a panel whose host holds the project (VS Code: `files` of its hello), a reply's link to a file goes to the host
 * first, which opens it in its editor at the line named (`reveal` of `file:<path>`, #148); a file the host's project
 * does not have opens in the app's own viewer, as everywhere else.
 */
function HostFileLinks({ children }: { readonly children: ReactNode }): ReactNode {
  const viewer = use(FileLinkContext);
  const { files } = useEmbed();
  const host = embed;
  if (files === null || host === null || viewer === null) return children;
  const open = (href: string): void => {
    const named = href.trim();
    void host.reveal(named.startsWith("file:") ? named : `file:${named}`).then((shown) => {
      if (!shown) viewer(href);
    });
  };
  return <FileLinkContext value={open}>{children}</FileLinkContext>;
}

/** The framing app's name as the theme menu says it; the system's when no app frames the view. */
function hostName(host: string | null): string {
  if (host === null) return "the system";
  const known: Readonly<Record<string, string>> = {
    siyuan: "SiYuan",
    vscode: "VS Code",
    zen: "Zen",
  };
  return known[host] ?? host.charAt(0).toUpperCase() + host.slice(1);
}

/**
 * The lite view's theme (V257): match the app that frames it (its light or dark, and its colours), the system's when
 * none does, or the app's own light or dark theme, and which one. Kept in this browser for every lite view.
 */
function ThemeMenu(): ReactNode {
  const { host } = useEmbed();
  const own = useLiteTheme();
  const shown = useShownTheme();
  const kept = useSystemThemes();
  const mode = own === LITE_APP ? "app" : own === null ? "match" : shown.mode;
  const label = "Theme";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        title={label}
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), HEADER_BUTTON)}
      >
        {shown.mode === "dark" ? <Moon className={HEADER_ICON} /> : <Sun className={HEADER_ICON} />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-56 overflow-y-auto">
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(next: unknown) => {
            if (next === "app") setLiteTheme(LITE_APP);
            else if (next === "match") setLiteTheme(null);
            else if (next === "light") setLiteTheme(kept.light.id);
            else if (next === "dark") setLiteTheme(kept.dark.id);
          }}
        >
          <DropdownMenuRadioItem value="app">Match {brand.name}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="match">Match {hostName(host)}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {shown.mode === "dark" ? "Dark themes" : "Light themes"}
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={own ?? ""}
            onValueChange={(next) => {
              if (typeof next === "string") setLiteTheme(next);
            }}
          >
            {THEMES.filter((theme) => theme.mode === shown.mode).map((theme) => (
              <DropdownMenuRadioItem key={theme.id} value={theme.id}>
                {theme.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** This page's storage, or null in a frame the browser keeps from it. */
function pageStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Where the full app has a chat, in the desktop app or in a browser tab, which can show a thread of it too. */
const chatAddress = (threadId: ThreadId | null, where: FullAppPlace, thread?: string): string =>
  where === "desktop"
    ? desktopAppLink(threadId, window.location.origin)
    : fullAppAddress(threadId, thread);

async function openFullApp(
  threadId: ThreadId | null,
  where: FullAppPlace,
  thread?: string,
): Promise<void> {
  // Whole, for the host: the full app's own address is relative to this page.
  const url = new URL(chatAddress(threadId, where, thread), window.location.href).href;
  if (embed !== null && (await embed.open(url))) return;
  if (where === "desktop") window.location.assign(url);
  else window.open(url, "_blank", "noopener");
}

/** A chat a message names opens in the full app: the panel shows the one it is in. */
const openNamedChat = (threadId: ThreadId): void =>
  void openFullApp(threadId, fullAppPlace(pageStorage()));

/**
 * The ids of the chat's threads stand in the texts inside as the threads' names, as in the full app; a press opens the
 * thread there, as the panel has no Workbench.
 */
function NamedThreads({
  client,
  chat,
  children,
}: {
  readonly client: AppClient;
  readonly chat: ThreadId | null;
  readonly children: ReactNode;
}): ReactNode {
  const names = useThreadNames(useChatThreadList(client, chat).list);
  const open = useCallback(
    (thread: string): void => void openFullApp(chat, fullAppPlace(pageStorage()), thread),
    [chat],
  );
  return (
    <ThreadLinkContext value={open}>
      <ThreadNamesContext value={names}>{children}</ThreadNamesContext>
    </ThreadLinkContext>
  );
}

/**
 * The arrow to the full app: it opens the chat where this panel chose last, a browser tab until it chooses. Its menu
 * opens the chat in the desktop app (through its `omp-app://` link, which the system hands to it) or in a browser tab,
 * and keeps that choice for the arrow. In another app's frame the host opens it when it can (`embed.open`): a frame in
 * an editor's webview may open no window or other app's link itself (VS Code's), and an `omp-app://` link the frame
 * followed would leave the panel blank. A host that does not answer leaves it to the view, which opens it as a page does.
 */
function FullApp({ threadId }: { readonly threadId: ThreadId | null }): ReactNode {
  const [place, setPlace] = useState<FullAppPlace>(() => fullAppPlace(pageStorage()));
  const openIn = async (where: FullAppPlace): Promise<void> => {
    keepFullAppPlace(pageStorage(), where);
    setPlace(where);
    await openFullApp(threadId, where);
  };
  const label = place === "desktop" ? "Open in the desktop app" : "Open in the full app";
  return (
    <div className="flex shrink-0 items-center">
      <a
        href={chatAddress(threadId, place)}
        {...(place === "browser" ? { target: "_blank", rel: "noopener" } : {})}
        onClick={(event) => {
          // Outside another app's frame the link opens as links do.
          if (embed === null) return;
          event.preventDefault();
          void openIn(place);
        }}
        aria-label={label}
        title={label}
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), HEADER_BUTTON)}
      >
        <SquareArrowOutUpRight className={HEADER_ICON} />
      </a>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Where the full app opens"
          title="Where the full app opens"
          className="flex h-9 w-5 shrink-0 items-center justify-center rounded-lg text-t3 outline-none hover:bg-l1 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-l2 max-sm:h-11 max-sm:w-7 tablet:h-11 tablet:w-7"
        >
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onClick={() => void openIn("desktop")}>
            <span className="flex-1">Open in the desktop app</span>
            {place === "desktop" && <Check aria-label="The arrow's choice" />}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void openIn("browser")}>
            <span className="flex-1">Open in a browser tab</span>
            {place === "browser" && <Check aria-label="The arrow's choice" />}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
