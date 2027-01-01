import type { AppClient } from "@omp-app/client";
import { ChatSessionPort, type FolderPath, type ThreadId } from "@omp-app/contracts";
import {
  Activity,
  type ReactNode,
  type Ref,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { HelperName, HelperView } from "../agents/HelperView";
import { Boundary } from "../Boundary";
import type { ComposerHandle } from "../chat/Composer";
import type { ChatController, ChatTarget } from "../chat/controller";
import { type NewChatsOn, newChatsOn, OMP_ID, useNewChatsOn } from "../chat/newChatsOn";
import { newChatHome, unsentMessages } from "../chat/unsent";
import { DashboardPlace } from "../dashboard/DashboardPlace";
import { attend } from "../inbox/feed";
import { FileOpenerScope, LinkPlace } from "../links/LinkEngine";
import { OpenFile } from "../panels/files/OpenFile";
import { showPanel } from "../panels/panel-state";
import { SidePanel } from "../panels/SidePanel";
import { isPhone } from "../phone";
import { AgentPlace } from "../standing/AgentPlace";
import { agentNamed } from "../standing/useAgents";
import { Caret } from "./caret";
import { chatCache } from "./chatCache";
import { firstWritten } from "./leftOver";
import type { PlaceStore } from "./placeStore";
import { chatUnder, type FileOver, isFresh, now, type Place, type Places } from "./places";
import { type ChatHost, ChatName, type OpenChat, ShownChat } from "./ShownChat";

/** The chat in the middle and its message box, for the palette. */
export interface FocusedChat {
  readonly controller: ChatController;
  readonly composer: ComposerHandle | undefined;
}

/** What the rest of the window asks of its middle. */
export interface MiddleHandle {
  /** The chat shown; null while something else is in the middle, or over it. */
  readonly focused: () => FocusedChat | null;
  /** Whether this page has the chat open, shown or kept: its own events tell what its runs come to. */
  readonly holds: (id: ThreadId) => boolean;
}

/**
 * The middle of the window: one place at a time (`places.ts`), with the side panel beside it. A chat, the dashboard or an
 * agent's page takes the whole room; a file opened from a chat or a panel lies over it, and gives it back as it was. The
 * dashboard, an agent's page and a chat's helper lie over the chat too, which stays open under them and is the side panel's.
 */
export function Middle({
  client,
  places,
  folder,
  phone,
  panel,
  leading,
  onChat,
  onOpenChat,
  onGoal,
  onThread,
  ref,
}: {
  readonly client: AppClient;
  readonly places: PlaceStore;
  readonly folder: FolderPath;
  readonly phone: boolean;
  /** The side panel to show beside the place, a registry id; null while it is put away, and on a phone. */
  readonly panel: string | null;
  /** While the chat list is hidden: what brings it back, before the name of what is shown. */
  readonly leading?: ReactNode;
  /** The chat in the middle, or under what lies over it, for the side panel and what stands beside it. */
  readonly onChat: (chat: ChatController | null) => void;
  readonly onOpenChat: (target: ChatTarget) => void;
  readonly onGoal: (chat: ChatController) => void;
  /** Shows a job's thread, in its chat. */
  readonly onThread: (thread: string, chat: string | null) => void;
  readonly ref: Ref<MiddleHandle>;
}): ReactNode {
  const state = useSyncExternalStore(places.subscribe, places.getSnapshot);
  const here = now(state);
  const [caret] = useState(() => new Caret());
  const [composers] = useState(() => new Map<string, ComposerHandle>());
  const [controllers, setControllers] = useState<ReadonlyMap<string, ChatController>>(new Map());
  /** The chats begun in this page keep the name they had as new ones, so that nothing of them is drawn anew. */
  const [begun] = useState(() => new Map<ThreadId, OpenChat>());

  const under = chatUnder(state);
  const { known } = useNewChatsOn(client);
  const opens = (place: ChatPlace): OpenChat => openChatOf(place, state, begun, newChatsOn(client));
  // What new chats begin on was never heard on this device: a moment later it is, and the chat is not begun on another.
  const main = under === null || (isFresh(under) && !known) ? null : opens(under);
  const chats = drawn(state, main, opens, composers);
  // A new chat left with nothing in its box: the next one begins on the standard program again.
  const { key: freshKey } = state.fresh;
  const freshDrawn = chats.some(({ box }) => box === freshKey) ? freshKey : null;
  const drawnBefore = useRef<string | null>(null);
  useEffect(() => {
    if (drawnBefore.current === freshKey && freshDrawn === null) places.runOn(freshKey, null);
    drawnBefore.current = freshDrawn;
  }, [places, freshKey, freshDrawn]);
  const inFront =
    here.file === undefined && (here.place.kind === "chat" || here.place.kind === "new");
  const chatShown = inFront && !(phone && here.list === true);
  const controller = main === null ? null : (controllers.get(main.id) ?? null);

  /** What the page shows now, for its chats that were opened before. */
  const latest = useRef({ main, chatShown, controllers });
  latest.current = { main, chatShown, controllers };

  /** What a new chat of this program keeps to; nothing to keep to where the server has omp alone. */
  const programNamed = (harness: string | undefined): string | undefined =>
    harness ?? (newChatsOn(client).getSnapshot().programs.length > 0 ? OMP_ID : undefined);

  const [host] = useState<ChatHost>(() => ({
    client,
    caret,
    composers,
    onController: (chat, next) => {
      setControllers((all) => {
        const changed = new Map(all);
        if (next === null) changed.delete(chat.id);
        else changed.set(chat.id, next);
        return changed;
      });
      if (next === null) return;
      attend(next, (id) => {
        const { main: shown, chatShown: open, controllers: all } = latest.current;
        return (
          open &&
          shown !== null &&
          all.get(shown.id)?.threadId === id &&
          document.visibilityState === "visible" &&
          document.hasFocus()
        );
      });
    },
    onSent: (chat, made) => {
      if (made === null) {
        const { target } = chat;
        places.sent(chat.box, programNamed(target.kind === "new" ? target.harness : undefined));
        void takeLeftOver(places);
        return;
      }
      begun.set(made.id, chat);
      const { key, id, file, was } = made;
      places.became(key, { id, file, folder: chat.folder }, was);
      void takeLeftOver(places);
    },
    onBack: ({ newChatKey, threadId, harness }) => {
      if (threadId !== null) begun.delete(threadId);
      places.cameBack(newChatKey, threadId, programNamed(harness));
      void takeLeftOver(places);
    },
    onHelper: (chat, folder, { id, file }) => {
      const { threadId, sessionFile } = chat;
      if (threadId !== null)
        places.go({
          place: {
            kind: "helper",
            id,
            file,
            chat: { kind: "chat", id: threadId, file: sessionFile, folder },
          },
        });
    },
    onNewChat: () => places.go({ place: { kind: "new" } }),
    onRunOn: (chat, program) => {
      places.runOn(chat.box, program);
      // Back to the words, once the box is drawn anew and the menu this was chosen in is gone, which takes the caret with
      // it. Not on a phone, whose keyboard would come up.
      if (!isPhone()) requestAnimationFrame(() => caret.request(chat.id));
    },
  }));

  useEffect(() => onChat(controller), [controller, onChat]);
  useImperativeHandle(
    ref,
    () => ({
      focused: () =>
        !chatShown || main === null || controller === null
          ? null
          : { controller, composer: composers.get(main.id) },
      holds: (id) =>
        chatCache.holds(client, id) ||
        [...controllers.values()].some((each) => each.threadId === id),
    }),
    [chatShown, main, controller, composers, controllers, client],
  );

  // The chat gone to has the caret in its message box.
  const caretFor = chatShown ? main?.id : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each step asks for the caret again
  useEffect(() => {
    if (caretFor !== undefined) caret.request(caretFor);
  }, [caret, caretFor, here.n]);

  // A side panel that goes takes the keys that were in it: the chat's message box has them again.
  const mainId = main?.id;
  useEffect(() => {
    if (panel !== null || mainId === undefined) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === null || document.activeElement === document.body)
        caret.request(mainId);
    });
    return () => cancelAnimationFrame(frame);
  }, [caret, panel, mainId]);

  // The folder shown keeps a new chat ready on the server, so "New chat" here opens at once (#2760); an older server
  // refuses the call, and the page goes on.
  useEffect(() => {
    client
      .port(ChatSessionPort)
      .prepareNew({ folderPath: folder })
      .catch(() => undefined);
  }, [client, folder]);

  useEffect(() => void settleOld(places), [places]);

  /** A file of a folder, over what is in the middle. */
  const openFile = useCallback(
    (file: FileOver) => places.go({ place: now(places.getSnapshot()).place, file }),
    [places],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {leading !== undefined && (
        <div className="flex h-9 shrink-0 items-center gap-1.5 px-1.5">
          {leading}
          <span className="min-w-0 truncate text-xs text-t2">
            <PlaceName place={here.place} controller={controller} />
          </span>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <FileOpenerScope open={phone ? null : openFile}>
          <div data-middle={here.place.kind} className="relative min-w-0 flex-1">
            {chats.map((chat) => (
              <Layer key={chat.id} shown={inFront && chat === main}>
                <ShownChat chat={chat} host={host} />
              </Layer>
            ))}
            <Dashboard
              client={client}
              shown={here.place.kind === "dashboard" && here.file === undefined}
              onOpenChat={onOpenChat}
            />
            {here.place.kind === "helper" && here.file === undefined && (
              <Boundary key={`${here.place.chat.id} ${here.place.id}`}>
                <LinkPlace folder={here.place.chat.folder} back="Subagent">
                  <HelperView
                    client={client}
                    controller={controller}
                    id={here.place.id}
                    file={here.place.file}
                    onChat={() => places.toChat()}
                    onAll={() => showPanel("agents")}
                  />
                </LinkPlace>
              </Boundary>
            )}
            {here.place.kind === "agent" && here.file === undefined && (
              <Boundary key={here.place.id}>
                <AgentPlace
                  client={client}
                  id={here.place.id}
                  onThread={onThread}
                  onGone={(id) => places.forget({ kind: "agent", id })}
                />
              </Boundary>
            )}
            {here.file !== undefined && (
              <Boundary key={`${here.file.folder}\n${here.file.path}`}>
                <OpenFile client={client} file={here.file} places={places} />
              </Boundary>
            )}
          </div>
          {panel !== null && (
            <SidePanel
              panel={panel}
              host={{
                client,
                folder,
                chat: controller,
                openGoal: onGoal,
                openChat: onOpenChat,
                openFileWide: (path) => openFile({ folder, path }),
              }}
            />
          )}
        </FileOpenerScope>
      </div>
    </div>
  );
}

/**
 * One of the page's layers, the size of the middle. One that is not shown keeps its size, only out of sight, of the
 * pointer, of the keys and of a screen reader (#2832): hidden with `display: none` its lists were measured at 0 and back
 * each time, and a chat drew its rows for a scroll place it no longer had. The browser skips its rendering
 * (`content-visibility`), so that a change to the whole app restyles and lays out what is shown only.
 */
function Layer({
  shown,
  children,
}: {
  readonly shown: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      className={
        shown ? "absolute inset-0" : "invisible absolute inset-0 [content-visibility:hidden]"
      }
      data-hidden={shown ? undefined : ""}
      aria-hidden={shown ? undefined : true}
      inert={!shown}
    >
      {children}
    </div>
  );
}

/**
 * The dashboard, from when it was first opened. While something else is shown it rests (`Activity`): what is written in it
 * stays, and it reads and follows nothing. Its usage, queue and every chat's threads were read and drawn all day beside
 * the chat being typed in.
 */
function Dashboard({
  client,
  shown,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly shown: boolean;
  readonly onOpenChat: (target: ChatTarget) => void;
}): ReactNode {
  const [opened, setOpened] = useState(shown);
  if (shown && !opened) setOpened(true);
  if (!opened) return null;
  return (
    <Activity mode={shown ? "visible" : "hidden"}>
      <div className="absolute inset-0">
        <Boundary>
          <Suspense fallback={null}>
            <DashboardPlace client={client} onOpenChat={onOpenChat} />
          </Suspense>
        </Boundary>
      </div>
    </Activity>
  );
}

/** What is in the middle, by name, where its own page does not say it. */
export function PlaceName({
  place,
  controller,
}: {
  readonly place: Place;
  readonly controller: ChatController | null;
}): ReactNode {
  if (place.kind === "dashboard") return "Dashboard";
  if (place.kind === "agent") return agentNamed(place.id);
  if (place.kind === "helper") return <HelperName controller={controller} id={place.id} />;
  return controller === null ? null : <ChatName controller={controller} />;
}

type ChatPlace = Extract<Place, { kind: "chat" | "new" }>;

function openChatOf(
  place: ChatPlace,
  { fresh, on }: Places,
  begun: ReadonlyMap<ThreadId, OpenChat>,
  programs: NewChatsOn,
): OpenChat {
  if (place.kind === "new") {
    const { key, folder } = place.sent ?? fresh;
    const chosen = on?.[key];
    // Words that went keep to their program, also on a server that has it no more: it says so, and they come back.
    const harness =
      place.sent === undefined ? programs.runs(chosen) : chosen === OMP_ID ? undefined : chosen;
    // Its folder is part of its name: a new chat begins in one, so in another it is opened anew, with the same words.
    return {
      id: `${key} ${folder}`,
      box: key,
      target: { kind: "new", folder, ...(harness === undefined ? {} : { harness }) },
      folder,
    };
  }
  return {
    id: begun.get(place.id)?.id ?? place.id,
    box: place.id,
    target: { kind: "existing", threadId: place.id, sessionFile: place.file },
    folder: place.folder,
  };
}

/**
 * The chats the page draws: the one in the middle or under what lies over it; new ones whose first message is still on
 * its way, until they have their chat's id; and the new chat not begun while its box holds something, as a file in it is
 * in that chat's own folder.
 */
function drawn(
  state: Places,
  main: OpenChat | null,
  opens: (place: ChatPlace) => OpenChat,
  composers: ReadonlyMap<string, ComposerHandle>,
): readonly OpenChat[] {
  const chats = main === null ? [] : [main];
  const add = (place: ChatPlace, wanted: (chat: OpenChat) => boolean): void => {
    const chat = opens(place);
    if (wanted(chat) && !chats.some(({ id }) => id === chat.id)) chats.push(chat);
  };
  for (const { place } of state.steps)
    if (place.kind === "new" && !isFresh(place)) add(place, () => true);
  add({ kind: "new" }, ({ id }) => composers.get(id)?.holds() === true);
  return chats;
}

/**
 * What an earlier page left: a new chat whose first message is no longer on its way was sent from elsewhere or came back
 * (its chat is in the list by now, its words in its box: New chat goes on with them); and the new chats a version with
 * workspaces had written in.
 */
async function settleOld(places: PlaceStore): Promise<void> {
  for (const { place } of places.getSnapshot().steps) {
    if (place.kind !== "new" || place.sent === undefined) continue;
    const { key } = place.sent;
    if ((await unsentMessages.of(newChatHome(key))).length === 0) places.lost(key);
  }
  await takeLeftOver(places);
}

/** New chat with an empty box goes on with the next of the new chats that were written in elsewhere (`Places.left`). */
export async function takeLeftOver(places: PlaceStore): Promise<void> {
  const { fresh, left } = places.getSnapshot();
  if (left.length === 0) return;
  const next = await firstWritten([fresh.key, ...left]);
  if (next !== fresh.key) places.takeLeft(next);
}
