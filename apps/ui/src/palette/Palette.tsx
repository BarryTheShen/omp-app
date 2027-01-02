import type { AppClient } from "@omp-app/client";
import { asSentence, type FileSearchCandidate, RunningChatsPort } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { CornerDownLeft } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ChatController, ChatTarget } from "../chat/controller";
import { holdChats } from "../chat/holdChats";
import type { ChatModel } from "../chat/store";
import { mentionText } from "../chat/triggers";
import { useLacks } from "../chat/useLacks";
import { focusNewTodo, showTodoList } from "../dashboard/waiting";
import { saveDebugLog, savedDebugLogText } from "../debugLog";
import { debugLogFailureText } from "../debugLogWords";
import {
  type Bridge,
  type DesktopServers,
  desktopBridge,
  desktopServers,
  openDesktopServer,
  refusalText,
  type ServerChoice,
  serverLabel,
} from "../desktop/bridge";
import { LOCAL_SERVER_LABEL, remoteServerLabel } from "../desktop/ServerSection";
import { KEYS, keycap } from "../keys/table";
import { showPanel, togglePanel, usePanelState } from "../panels/panel-state";
import { panelsOf } from "../panels/registry";
import type { MiddleHandle } from "../place/Middle";
import type { PlaceStore } from "../place/placeStore";
import { setSetupOpen } from "../setup/open";
import { snippet, useMeaningSearch } from "../sidebar/meaning";
import { type ChatList, searchableChats } from "../sidebar/useChatList";
import { TO_ALL } from "../standing/toAll";
import { hasToAll } from "../standing/useToAll";
import { setSystemTheme, setThemeChoice, setThemeMode } from "../theme/theme";
import { THEMES } from "../theme/themes";
import { useTours } from "../tour/data";
import { startTour } from "../tour/runner";
import { pickModel } from "./pickModel";

const SCOPES = ["All", "Commands", "Files", "Chats", "Models"] as const;
type Scope = (typeof SCOPES)[number];

interface Item {
  readonly key: string;
  readonly group: Exclude<Scope, "All">;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly keys?: string | undefined;
  readonly run: () => void;
  /** Found by typing only (each theme, each tour, each of omp's commands): an empty palette leaves it out. */
  readonly typed?: true;
  /** Already what a search found for the query (a file, a chat by meaning): the words need not be in its name. */
  readonly found?: true;
}

/**
 * The rows a group shows: a palette is searched, not scrolled, and every row is drawn when it opens and at every key.
 * Before anything is typed the chats and the models show their first ones; once something is, each group its first
 * matches. A group with more says so under its rows.
 */
const BROWSE_ROWS = 8;
const FOUND_ROWS = 30;

const FILE_PAUSE_MS = 120;

/**
 * The shown chat's modes: plan mode on or off (where omp offers it), a goal when the chat has none going, the
 * chat's side questions (omp's `/btw`), and its pause (omp's `/pause`).
 */
function chatModes(
  controller: ChatController | null,
  close: (then: () => void) => void,
  onSetGoal: (controller: ChatController) => void,
): readonly Item[] {
  if (controller === null) return [];
  const { planMode, goal, pausedAt } = controller.store.getSnapshot();
  const items: Item[] = [];
  if (planMode?.available === true) {
    const enabled = planMode.enabled;
    items.push({
      key: "chat:plan",
      group: "Commands",
      label: enabled ? "Turn plan mode off" : "Turn plan mode on",
      keys: keycap(KEYS.planMode),
      run: () =>
        close(() => {
          controller
            .setPlanMode(!enabled)
            .catch((failure: unknown) =>
              controller.store.toast(
                `Could not change plan mode. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
                "error",
              ),
            );
        }),
    });
  }
  const paused = pausedAt !== null;
  items.push({
    key: "chat:pause",
    group: "Commands",
    label: paused ? "Resume this chat" : "Pause this chat",
    detail: paused ? undefined : "Agents pause at their next step",
    run: () =>
      close(() => {
        (paused ? controller.resume() : controller.pause()).catch((failure: unknown) =>
          controller.store.toast(
            `${paused ? "Resume" : "Pause"}: ${failure instanceof Error ? failure.message : String(failure)}`,
            "error",
          ),
        );
      }),
  });
  if (
    controller.can("goal") &&
    (goal === null || goal.status === "dropped" || goal.status === "complete")
  ) {
    items.push({
      key: "chat:goal",
      group: "Commands",
      label: "Set a goal for this chat…",
      run: () => close(() => onSetGoal(controller)),
    });
  }
  if (controller.can("roles"))
    items.push({
      key: "chat:models",
      group: "Commands",
      label: KEYS.modelHub.label,
      keys: keycap(KEYS.modelHub),
      run: () => close(() => controller.modelHubToggle.show()),
    });
  if (controller.can("secrets"))
    items.push({
      key: "chat:secret",
      group: "Commands",
      label: "Add secret…",
      detail: "The agent sees only its placeholder",
      run: () => close(() => controller.addSecretToggle.show()),
    });
  return items;
}

/**
 * The desktop window's servers, in the window only: add another (its address and one-time code, in the Add a server
 * dialog), this computer's server, and the servers on other computers the window opened, but the one it shows, by the
 * names given them.
 */
function windowServers(
  bridge: Bridge | null,
  servers: DesktopServers | null,
  close: (then: () => void) => void,
  onAddServer: () => void,
  controller: ChatController | null,
): readonly Item[] {
  if (bridge === null) return [];
  const move = (choice: ServerChoice) => () =>
    close(() => {
      openDesktopServer(bridge, choice).catch((failure: unknown) =>
        controller?.store.toast(
          `Could not open the server. ${asSentence(refusalText(failure))}`,
          "error",
        ),
      );
    });
  const items: Item[] = [
    {
      key: "server:add",
      group: "Commands",
      label: "Add server…",
      run: () => close(onAddServer),
    },
  ];
  if (servers === null) return items;
  if (servers.current !== null) {
    items.push({
      key: "server:local",
      group: "Commands",
      label: LOCAL_SERVER_LABEL,
      run: move({ kind: "local" }),
    });
  }
  for (const host of servers.remote) {
    if (host === servers.current) continue;
    items.push({
      key: `server:${host}`,
      group: "Commands",
      label: remoteServerLabel(serverLabel(servers, host)),
      run: move({ kind: "host", host }),
    });
  }
  return items;
}

/**
 * The palette (Ctrl+K), as Tern's: the app's commands and omp's, the folder's files, the chats and the models, each a
 * scope, with "All" by default. A file or one of omp's commands goes into the shown chat's message box.
 */
export function Palette({
  open,
  onOpenChange,
  client,
  list,
  places,
  middle,
  folder,
  onOpenChat,
  onNewChat,
  onShortcuts,
  onSetGoal,
  onSettings,
  onDashboard,
  onAddServer,
  onNewWindow,
  onInbox,
  onWhatsNew,
  onToAll,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly client: AppClient;
  readonly list: ChatList;
  readonly places: PlaceStore;
  readonly middle: RefObject<MiddleHandle | null>;
  readonly folder: string;
  readonly onOpenChat: (target: ChatTarget) => void;
  readonly onNewChat: () => void;
  readonly onShortcuts: () => void;
  /** Opens the goal dialog for a chat. */
  readonly onSetGoal: (controller: ChatController) => void;
  readonly onSettings: () => void;
  /** Opens the dashboard: usage windows, pace, rules and the queue (#2836). */
  readonly onDashboard: () => void;
  /** Opens the Add a server dialog: an address and its one-time code (desktop window). */
  readonly onAddServer: () => void;
  /** Opens another desktop window, in the desktop window only. */
  readonly onNewWindow: () => void;
  /** Opens the inbox: the chats waiting for you, and what runs settled with while you were elsewhere. */
  readonly onInbox: () => void;
  /** Opens the What's new list: every update and its tours. */
  readonly onWhatsNew: () => void;
  /** Opens the message to all agents and chats. */
  readonly onToAll: () => void;
}): ReactNode {
  const [scope, setScope] = useState<Scope>("All");
  const [query, setQuery] = useState("");
  // The tours' own script loads after the page starts; their commands join the list when it is here.
  const tours = useTours()?.TOURS ?? [];
  /** The highlighted row's key: cmdk reports a highlight (also its own, as a search narrows the rows) only when told it. */
  const [highlighted, setHighlighted] = useState("");
  const sidePanel = usePanelState();
  const [commands, setCommands] = useState<readonly ChatHostCommand[]>([]);
  const [models, setModels] = useState<readonly ChatModel[]>([]);
  const [files, setFiles] = useState<readonly FileSearchCandidate[]>([]);
  const focused = open ? (middle.current?.focused() ?? null) : null;
  const controller = focused?.controller ?? null;
  const lacks = useLacks(controller);

  // Each opening starts afresh: all scopes, nothing typed (however it was closed: Esc, a click or a run).
  useEffect(() => {
    if (open) return;
    setQuery("");
    setScope("All");
    setHighlighted("");
  }, [open]);

  // What the shown chat offers, read as the palette opens.
  useEffect(() => {
    if (controller === null) return;
    let alive = true;
    controller
      .commands()
      .then((found) => alive && setCommands(found))
      .catch(() => undefined);
    controller
      .models()
      .then((found) => alive && setModels(found))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [controller]);

  // The desktop window's servers, read as the palette opens there.
  const bridge = desktopBridge();
  const [servers, setServers] = useState<DesktopServers | null>(null);
  useEffect(() => {
    if (!open || bridge === null) return;
    let alive = true;
    desktopServers(bridge)
      .then((found) => alive && setServers(found))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, bridge]);

  const wantsFiles = open && (scope === "Files" || scope === "All") && query.trim() !== "";
  useEffect(() => {
    if (!wantsFiles || controller === null) {
      setFiles([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      controller
        .searchFiles(query.trim())
        .then((found) => alive && setFiles(found.slice(0, 20)))
        .catch(() => undefined);
    }, FILE_PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [wantsFiles, query, controller]);

  // The chats closest in meaning, asked once typing pauses, while the palette shows chats.
  const meaning = useMeaningSearch(client, query, open && (scope === "All" || scope === "Chats"));
  const meaningMatches = meaning.kind === "found" ? meaning.matches : [];
  // A chat whose title has the words is listed by its title already; a search looks past the list's first page too.
  const typedWords = query.trim().toLowerCase();
  const lookingForChats = open && typedWords !== "" && (scope === "All" || scope === "Chats");
  const readOlder = list.readOlder;
  useEffect(() => {
    if (lookingForChats) readOlder();
  }, [lookingForChats, readOlder]);
  const chats = typedWords === "" ? list.sessions : searchableChats(list);
  const titled = new Set(
    chats
      .filter((session) =>
        (session.displayTitle ?? session.title ?? session.firstPrompt ?? "")
          .toLowerCase()
          .includes(typedWords),
      )
      .map((session) => session.id),
  );

  const close = (then: () => void): void => {
    onOpenChange(false);
    // After the palette lets go of the focus, so the action can move it.
    requestAnimationFrame(then);
  };

  // Rows for the palette as it is now: cheap, and only while it is open.
  const items: readonly Item[] = (() => {
    const all: Item[] = [
      {
        key: "app:newChat",
        group: "Commands",
        label: KEYS.newChat.label,
        keys: keycap(KEYS.newChat),
        run: () => close(onNewChat),
      },
      // A browser has its own buttons for these.
      ...(bridge === null ? [] : ([-1, 1] as const))
        .filter((direction) => places.canGo(direction))
        .map((direction) => {
          const id = direction < 0 ? "back" : "forward";
          return {
            key: `app:${id}`,
            group: "Commands" as const,
            label: KEYS[id].label,
            keys: keycap(KEYS[id]),
            run: () => close(() => places.step(direction)),
          };
        }),
      {
        key: "theme:system",
        group: "Commands",
        label: "Theme: match the system",
        typed: true,
        run: () => close(() => setThemeMode("system")),
      },
      ...THEMES.map((theme) => ({
        key: `theme:${theme.id}`,
        group: "Commands" as const,
        label: `Theme: ${theme.name}`,
        detail: theme.mode === "dark" ? "Dark" : "Light",
        typed: true as const,
        // Chosen before the palette closes, so the preview never flicks back to the old theme.
        run: () => {
          setSystemTheme(theme.id);
          setThemeChoice(theme.id);
          close(() => undefined);
        },
      })),
      {
        key: "app:shortcuts",
        group: "Commands",
        label: KEYS.shortcuts.label,
        keys: keycap(KEYS.shortcuts),
        run: () => close(onShortcuts),
      },
      {
        key: "app:whatsNew",
        group: "Commands",
        label: "What's new",
        detail: "All updates and tours",
        run: () => close(onWhatsNew),
      },
      {
        key: "app:setup",
        group: "Commands",
        label: `Set up ${brand.name}`,
        detail: "A few questions, then suggested settings",
        run: () => close(() => setSetupOpen(true)),
      },
      ...(hasToAll(client)
        ? [
            {
              key: "app:toAll",
              group: "Commands" as const,
              label: `${TO_ALL.title}…`,
              detail: "Your agents and chats read the message",
              run: () => close(onToAll),
            },
          ]
        : []),
      ...chatModes(controller, close, onSetGoal),
      ...([true, false] as const).map((paused) => ({
        key: paused ? "chats:pauseAll" : "chats:resumeAll",
        group: "Commands" as const,
        label: paused ? "Pause all chats" : "Resume all chats",
        detail: paused ? "All running chats pause at their next step" : undefined,
        run: () =>
          close(() => {
            client
              .port(RunningChatsPort)
              .list({})
              .then(({ chats }) => holdChats(client, chats, paused))
              .catch((failure: unknown) =>
                controller?.store.toast(
                  failure instanceof Error ? failure.message : String(failure),
                  "error",
                ),
              );
          }),
      })),
      {
        key: "app:settings",
        group: "Commands",
        label: KEYS.settings.label,
        keys: keycap(KEYS.settings),
        run: () => close(onSettings),
      },
      {
        key: "app:dashboard",
        group: "Commands",
        label: KEYS.dashboard.label,
        detail: "Questions from all chats, the to-do list, usage and statistics",
        keys: keycap(KEYS.dashboard),
        run: () => close(onDashboard),
      },
      {
        key: "app:addTodo",
        group: "Commands",
        label: "Add a to-do",
        detail: "Opens the field for a new item in the dashboard's to-do list",
        run: () =>
          close(() => {
            onDashboard();
            focusNewTodo();
          }),
      },
      {
        key: "app:openTodos",
        group: "Commands",
        label: "Open the to-do list",
        detail: "The list that you and your chats' agents share, on the dashboard",
        run: () =>
          close(() => {
            onDashboard();
            showTodoList();
          }),
      },
      {
        key: "app:sidePanel",
        group: "Commands",
        label: sidePanel.open ? "Hide the side panel" : "Show the side panel",
        keys: keycap(KEYS.sidePanel),
        run: () => close(togglePanel),
      },
      {
        key: "app:inbox",
        group: "Commands",
        label: "Inbox",
        detail: "Chats that are waiting for you, and turns that ended while you were away",
        run: () => close(onInbox),
      },
      {
        key: "app:debugLog",
        group: "Commands",
        label: "Save debug log",
        detail: "A file about the app's activity, to attach to an issue",
        run: () =>
          close(() => {
            saveDebugLog(client).then(
              (fileName) => controller?.store.toast(savedDebugLogText(fileName), "info"),
              (failure: unknown) => controller?.store.toast(debugLogFailureText(failure), "error"),
            );
          }),
      },
      // Another desktop window; a browser has none to open.
      ...(bridge === null
        ? []
        : [
            {
              key: "app:newWindow",
              group: "Commands" as const,
              label: KEYS.newWindow.label,
              keys: keycap(KEYS.newWindow),
              run: () => close(onNewWindow),
            },
          ]),
      ...panelsOf(lacks).map((panel) => ({
        key: `panel:${panel.id}`,
        group: "Commands" as const,
        label: `Side panel: ${panel.title}`,
        run: () => close(() => showPanel(panel.id)),
      })),
      ...tours.map((tour) => ({
        key: `tour:${tour.id}`,
        group: "Commands" as const,
        label: `Tour: ${tour.title}`,
        detail: `${tour.minutes} min`,
        typed: true as const,
        run: () => close(() => startTour(tour, places)),
      })),
      ...windowServers(bridge, servers, close, onAddServer, controller),
      ...commands.map((command) => ({
        key: `omp:${command.name}`,
        group: "Commands" as const,
        label: `/${command.name}`,
        detail: command.description,
        typed: true as const,
        run: () => close(() => focused?.composer?.insert(`/${command.name} `)),
      })),
      ...files.map((file) => ({
        key: `file:${file.path}`,
        group: "Files" as const,
        label: file.path,
        run: () => close(() => focused?.composer?.insert(mentionText(file.path))),
      })),
      ...chats.map((session) => ({
        key: `chat:${session.id}`,
        group: "Chats" as const,
        label: session.displayTitle ?? session.title ?? session.firstPrompt ?? "Untitled chat",
        run: () =>
          close(() =>
            onOpenChat({
              kind: "existing",
              threadId: session.id,
              sessionFile: session.sessionFile,
            }),
          ),
      })),
      // After the chats whose title has the words, the ones whose talk is closest in meaning (Search by meaning).
      ...meaningMatches
        .filter((match) => !titled.has(match.threadId))
        .map((match) => ({
          key: `meaning:${match.threadId}`,
          group: "Chats" as const,
          label: match.title === "" ? "Untitled chat" : match.title,
          detail: snippet(match.passage, query)
            .map((part) => part.text)
            .join(""),
          found: true as const,
          run: () =>
            close(() =>
              onOpenChat({
                kind: "existing",
                threadId: match.threadId,
                sessionFile: match.sessionFile,
                folder: match.folder,
              }),
            ),
        })),
      ...models.map((model) => ({
        key: `model:${model.provider}/${model.id}`,
        group: "Models" as const,
        label: model.name,
        detail: `${model.provider}/${model.id}`,
        run: () =>
          close(() => {
            if (controller !== null) void pickModel(controller, model);
          }),
      })),
    ];
    const needle = query.trim().toLowerCase();
    return all.filter(
      (item) =>
        (scope === "All" || item.group === scope) &&
        // A file, or a chat found by meaning, is already what a search found for the query.
        (item.group === "Files" ||
          item.found === true ||
          (needle === ""
            ? item.typed !== true
            : `${item.label} ${item.detail ?? ""}`.toLowerCase().includes(needle))),
    );
  })();

  const browsing = query.trim() === "";
  const groups = (["Commands", "Files", "Chats", "Models"] as const)
    .map((group) => {
      const members = items.filter((item) => item.group === group);
      // Before anything is typed, the commands show whole (their typed-only rows are left out above).
      const cap = browsing ? (group === "Commands" ? members.length : BROWSE_ROWS) : FOUND_ROWS;
      return { group, shown: members.slice(0, cap), more: Math.max(0, members.length - cap) };
    })
    .filter(({ shown }) => shown.length > 0);
  const typedOnly = browsing && (scope === "All" || scope === "Commands");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-tour="palette"
        showCloseButton={false}
        className="fixed inset-x-0 top-1/4 mx-auto gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Palette</DialogTitle>
        <Command
          shouldFilter={false}
          className="h-auto"
          value={highlighted}
          onValueChange={setHighlighted}
        >
          <CommandInput
            placeholder="Search commands, files, chats and models"
            value={query}
            onValueChange={setQuery}
            aria-label="Search the palette"
          />
          <ToggleGroup
            aria-label="Scope"
            className="px-2 pt-2"
            value={[scope]}
            onValueChange={(value: string[]) => {
              const next = value[0] as Scope | undefined;
              if (next !== undefined) setScope(next);
            }}
          >
            {SCOPES.map((each) => (
              <ToggleGroupItem key={each} value={each} size="sm" className="h-6 px-2 text-xs">
                {each}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <CommandList className="max-h-[50vh]" label="Palette">
            <CommandEmpty>
              {scope === "Files" && query.trim() === ""
                ? `Type to search ${folder}.`
                : "No results."}
            </CommandEmpty>
            {groups.map(({ group, shown, more }) => (
              <CommandGroup key={group} heading={group}>
                {shown.map((item) => (
                  <CommandItem key={item.key} value={item.key} onSelect={item.run}>
                    <span className="min-w-0 truncate text-t1">{item.label}</span>
                    {item.detail !== undefined && (
                      <span className="min-w-0 truncate text-xs text-t3 group-data-selected/command-item:text-t2">
                        {item.detail}
                      </span>
                    )}
                    {/* A shortcut slot, so the item's own check mark gives up the row's end to it. */}
                    {item.keys !== undefined && (
                      <CommandShortcut className="shrink-0 rounded-sm border border-l2 px-1 font-mono text-[11px] tracking-normal text-t2">
                        {item.keys}
                      </CommandShortcut>
                    )}
                  </CommandItem>
                ))}
                {more > 0 && (
                  <p className="px-2 py-1.5 text-xs text-t3">
                    {browsing
                      ? `Type to find ${more} more`
                      : `${more} more ${more === 1 ? "match" : "matches"}, keep typing`}
                  </p>
                )}
                {group === "Commands" && typedOnly && (
                  <p className="px-2 py-1.5 text-xs text-t3">
                    Type to search themes, tours and the chat's commands
                  </p>
                )}
              </CommandGroup>
            ))}
          </CommandList>
          <p className="border-t border-l2 px-3 py-1.5 text-xs text-t3">
            ↑↓ navigate · <CornerDownLeft aria-hidden className="inline size-3 align-[-0.125em]" />
            <span className="sr-only">enter</span> run · esc close
          </p>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
