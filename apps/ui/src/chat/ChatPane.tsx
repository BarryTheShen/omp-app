import { WorkspaceRelativePath } from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AgentHub } from "../agents/AgentHub";
import { agentRuns } from "../agents/agentOrder";
import { useHere } from "../here";
import { KEYS } from "../keys/table";
import { LiteEdits } from "../lite/LiteEdits";
import { LiteQuestions } from "../lite/LiteQuestions";
import { isLiteView } from "../lite/lite";
import { ModelHub } from "../models/ModelHub";
import { PageShare } from "../panels/files/PageShare";
import { useDrawn } from "../perf/drawn";
import { useWaitProbe } from "../perf/waits";
import { PlanCard } from "../plan/PlanCard";
import { hasPersistentChats } from "../standing/persistentChats";
import { matchesHotkey } from "../tour/keys";
import { FoldContext, type Folds, NO_FOLDS, nextFold } from "../vendor/collab-web/lib/fold";
import {
  type ReadEntry,
  WholeEntryContext,
  WholeStepContext,
} from "../vendor/collab-web/lib/whole";
import type { ToolRenderHost } from "../vendor/collab-web/tool-render/types";
import { backToBox } from "./backToBox";
import { Composer, type ComposerHandle } from "./Composer";
import type { ChatController } from "./controller";
import { FileChips } from "./FileChips";
import { HostRequests } from "./HostRequests";
import { keepModelLine, keptModelLine } from "./keptModelLine";
import { wordsOf } from "./mentionLabels";
import { SignInSoonStrip } from "./SignInSoonStrip";
import { Toast } from "./Toast";
import { type RowActions, TranscriptList } from "./TranscriptList";
import { userText } from "./userText";

/** A path a chat's tool wrote, relative to the chat's folder (#2836); null for one outside it. */
function inFolder(folder: string, path: string): string | null {
  const relative = path.startsWith("/")
    ? path.startsWith(`${folder}/`)
      ? path.slice(folder.length + 1)
      : null
    : path.replace(/^\.\//, "");
  if (relative === null || relative === "" || relative.split("/").includes("..")) return null;
  return relative;
}

/** What Edit brings back to the message box: the message's text and images; `key` tells one edit from the next. */
export interface ComposerRestore {
  readonly key: number;
  readonly text: string;
  readonly images: readonly ChatHostImage[];
}

/**
 * One chat: its transcript, what omp waits on, and the message box. Alt+O opens or folds every tool card and Alt+T
 * shows or hides every thinking block, anywhere in the pane; Alt+A opens or closes the Agent Hub, as does the agents
 * pill above the box, and a task card's agent opens it on that agent; Ctrl+P and Shift+Ctrl+P switch to the next or
 * previous role's model, as in omp.
 */
export function ChatPane({
  controller,
  onComposer,
}: {
  readonly controller: ChatController;
  /** The message box's handle, for the palette; null once it is gone. */
  readonly onComposer?: (handle: ComposerHandle | null) => void;
}): ReactNode {
  const snapshot = useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot);
  useDrawn("chat");
  // The open's `drawn_ms`: the frame the chat's first rows paint in (an animation frame runs just before its paint).
  const rowsShown = snapshot.entries.length > 0;
  const opening = controller.target.kind === "existing" && snapshot.phase === "connecting";
  useWaitProbe(controller.client, "chat: first messages", opening && !rowsShown, "chat");
  // The copy this browser kept shows meanwhile: they wait for what came since, in the file or a reply being written.
  const { landed } = snapshot;
  const nothingNew = landed === 0 && !snapshot.working && snapshot.stream === null;
  const newest = opening && rowsShown && !landed;
  useWaitProbe(controller.client, "chat: newest messages", newest, "chat", nothingNew);
  useLayoutEffect(() => {
    if (!rowsShown) return;
    const frame = requestAnimationFrame(() => controller.noteDrawn());
    return () => cancelAnimationFrame(frame);
  }, [rowsShown, controller]);
  useEffect(
    () => controller.shown.start(() => document.visibilityState === "visible"),
    [controller],
  );
  // The box's model line from its first frame: what the chat last showed whole until its state says otherwise.
  const { model, role, thinkingLevel } = snapshot;
  useEffect(() => {
    if (model === null || thinkingLevel === null) return;
    const line = { model, role, thinkingLevel };
    // What a new chat begins with is what the next one starts with, too; a model picked in it later is its own.
    const begins = controller.isNew && keptModelLine(controller.threadId, false) === null;
    keepModelLine(controller.threadId, line);
    if (begins) keepModelLine(null, line);
  }, [controller, controller.threadId, model, role, thinkingLevel]);
  const kept =
    model !== null && thinkingLevel !== null
      ? null
      : keptModelLine(controller.threadId, controller.isNew);
  const loadOlder = useCallback(() => void controller.loadOlder(), [controller]);
  // An opened thinking block or notice whose text came cut reads its whole entry through the chat.
  const wholeEntry = useCallback<ReadEntry>(
    (entryId) => controller.wholeEntry(entryId),
    [controller],
  );
  // Stable, so the role track's timer is not restarted by every render while omp streams.
  const hideRoleTrack = useCallback(
    (id: number) => controller.store.hideRoleTrack(id),
    [controller],
  );
  // Stable for the same reason: a toast's own timer ends it.
  const hideToast = useCallback((id: number) => controller.store.dismissToast(id), [controller]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [restore, setRestore] = useState<ComposerRestore | null>(null);
  const here = useHere();
  /**
   * An edit on its way: omp goes back to before the message and the chat is read again, which takes a moment on a long
   * chat. Edit is offered again once it is through, so a second click cannot bring the message back twice.
   */
  const [editing, setEditing] = useState(false);
  const editingNow = useRef(false);
  const [folds, setFolds] = useState<Folds>(NO_FOLDS);
  /** The Agent Hub, while it is open: the subagent shown, or null for the list alone (the side panel opens it too). */
  const hub = useSyncExternalStore(controller.agentHub.subscribe, controller.agentHub.getSnapshot);
  const root = useRef<HTMLDivElement | null>(null);
  const openAgents = useCallback(() => controller.agentHub.open(), [controller]);
  const closeAgents = useCallback(() => {
    controller.agentHub.close();
    // The caret goes back to where Alt+A or the pill took it from; not on a touch screen, where it would raise the keyboard.
    if (!window.matchMedia("(pointer: coarse)").matches)
      root.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }, [controller]);
  // Task cards link the agents omp's roster knows; the ids change only when an agent comes or goes, not with progress.
  const agentIds = snapshot.agents.map((agent) => agent.id).join("\n");
  // Of a chat with many only the newest were read: one that is not among them is found as it is opened.
  const moreAgents = (snapshot.agentsUnread ?? 0) > 0;
  const host = useMemo<ToolRenderHost>(() => {
    const known = new Set(agentIds.split("\n"));
    return {
      hasAgent: (id) => moreAgents || known.has(id),
      openAgent: (id) => controller.agentHub.open(id),
      attachedFiles: (files) => <FileChips files={files} folder={() => controller.localFolder()} />,
      // An HTML file the chat wrote, as a page of its own on the paired devices (#2836).
      pageShare: (path) => {
        const relative = inFolder(controller.folder, path);
        const parsed = relative === null ? null : WorkspaceRelativePath.safeParse(relative);
        return parsed?.success === true ? (
          <PageShare client={controller.client} folder={controller.folder} path={parsed.data} />
        ) : null;
      },
    };
  }, [agentIds, moreAgents, controller]);
  const agentsRunning = snapshot.agents.filter(agentRuns).length;
  // What you sent, oldest first: the message box's Up and Down go through it, as omp's history does. A message's files,
  // and what was open in the app that embeds the panel, stay where they are: only what was typed comes back.
  const history = useMemo(
    () =>
      snapshot.entries
        .map(userText)
        .map((text) => (text === null ? "" : wordsOf(text)))
        .filter((text) => text !== ""),
    [snapshot.entries],
  );
  const waiting = snapshot.requests[0];
  const approval = waiting?.method === "ui.approve" ? waiting.id : null;
  const canEdit = !snapshot.working && snapshot.phase === "live" && !editing;
  const actions = useMemo<RowActions>(
    () => ({
      // omp's own `/retry`: the last failed turn, again.
      onRetry: () => controller.send("/retry"),
      continuesAt: snapshot.continuesAt,
      onDontContinue: () => controller.cancelContinue(),
      onSwitchModel: () => setModelPickerOpen(true),
      onSignIn: (name) => controller.signBackIn(name),
      isSignInMissing: (what) => controller.isSignInMissing(what),
      onStopShell: () => controller.stopShell(),
      onWholeShellOutput: (entryId) => controller.wholeShellOutput(entryId),
      onDismissNotice: (id) => controller.closeNotice(id),
      onShareOpened: (shareId) => controller.shareLinkUsed(shareId),
      onReopen: () => controller.reopen(),
      onNewChat: () => controller.startNewChat(),
      onEdit: (entryId) => {
        if (editingNow.current) return;
        editingNow.current = true;
        setEditing(true);
        controller
          .rewind(entryId)
          .then((back) => {
            if (back === null) return;
            if (here()) setRestore({ key: Date.now(), ...back });
            else backToBox(controller, [back]);
          })
          .catch((failure: unknown) =>
            controller.store.toast(
              `Could not edit that message: ${failure instanceof Error ? failure.message : String(failure)}`,
              "error",
            ),
          )
          .finally(() => {
            editingNow.current = false;
            setEditing(false);
          });
      },
      canEdit,
    }),
    [controller, canEdit, snapshot.continuesAt, here],
  );
  /** The message box's handle: the lite view's suggestions are sent through it, as Enter sends. */
  const composer = useRef<ComposerHandle | null>(null);
  const keepComposer = useCallback(
    (handle: ComposerHandle | null) => {
      composer.current = handle;
      onComposer?.(handle);
    },
    [onComposer],
  );
  const welcome = useMemo(
    () =>
      controller.isNew
        ? {
            folder: controller.folder,
            onSuggest: (text: string) => composer.current?.suggest(text),
          }
        : null,
    [controller],
  );
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // omp's Alt+M: the Models dialog, where each role gets its model.
    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.code === "KeyM"
    ) {
      event.preventDefault();
      controller.modelHubToggle.toggle();
      return;
    }
    if (matchesHotkey(event.nativeEvent, KEYS.helper.hotkey)) {
      event.preventDefault();
      if (hub === null) openAgents();
      else closeAgents();
      return;
    }
    // omp's plan mode, on or off; a refusal (work running, a goal active) is said in the transcript.
    if (
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      event.code === "KeyP"
    ) {
      event.preventDefault();
      const planMode = snapshot.planMode;
      if (planMode === null || !planMode.available) return;
      controller
        .setPlanMode(!planMode.enabled)
        .catch((failure: unknown) =>
          controller.store.toast(
            `Plan mode: ${failure instanceof Error ? failure.message : String(failure)}`,
            "error",
          ),
        );
      return;
    }
    // omp's Ctrl+P and Shift+Ctrl+P (⌘ too on an Apple device): the next or previous role's model (smol, default, slow,
    // as omp's roles are set), as the key table has them.
    const role = matchesHotkey(event.nativeEvent, KEYS.nextRole.hotkey)
      ? "forward"
      : matchesHotkey(event.nativeEvent, KEYS.previousRole.hotkey)
        ? "backward"
        : null;
    if (role !== null) {
      event.preventDefault();
      controller
        .cycleRole(role)
        .catch((failure: unknown) =>
          controller.store.toast(
            `Could not switch the model: ${failure instanceof Error ? failure.message : String(failure)}`,
            "error",
          ),
        );
      return;
    }
    // Open or fold every tool card, show or hide thinking: on Alt, as Ctrl+O is New chat's and Ctrl+T a browser's (#2831).
    const which = matchesHotkey(event.nativeEvent, KEYS.foldTools.hotkey)
      ? "tools"
      : matchesHotkey(event.nativeEvent, KEYS.foldThinking.hotkey)
        ? "thinking"
        : null;
    if (which === null) return;
    event.preventDefault();
    setFolds((current) => ({
      ...current,
      [which]: { open: !current[which].open, epoch: nextFold() },
    }));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the pane's keys, from its message box or its transcript
    <div ref={root} className="relative flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <FoldContext value={folds}>
        <WholeStepContext value={controller.wholeStep}>
          <WholeEntryContext value={wholeEntry}>
            <TranscriptList
              snapshot={snapshot}
              onNearTop={loadOlder}
              actions={actions}
              welcome={welcome}
              host={host}
              edge
              place={controller.threadId}
              client={controller.client}
              onDrawn={controller.noteShown}
              onFollows={controller.noteFollows}
              onSending={controller.onSending}
            />
          </WholeEntryContext>
        </WholeStepContext>
      </FoldContext>
      {/* omp's status line floats above what sits over the message box (omp's requests, the plan, the box itself) and
          never over them: an anchor of no height at their top, as wide and centred as the message box. */}
      <div className="px-4 max-sm:px-2">
        <div className="relative mx-auto h-0 max-w-[720px]">
          {snapshot.toast !== null && <Toast toast={snapshot.toast} onDone={hideToast} />}
        </div>
      </div>
      <SignInSoonStrip
        controller={controller}
        provider={(model ?? kept?.model)?.provider}
        hidden={snapshot.requests.length > 0}
      />
      <HostRequests controller={controller} requests={snapshot.requests} />
      {/* The lite view has no Questions panel: the questions asked without waiting show here, as omp's requests do. */}
      <LiteQuestions controller={controller} />
      {/* A lite view's host may say what the last reply changed in its documents (SiYuan's panel): shown here too. */}
      <LiteEdits controller={controller} />
      {/* omp proposed a plan: it waits for a decision while plan mode is on (a replayed, decided one never shows), above
          the message box as omp's other requests do, so the chat and the Questions panel (which lists it too) stay usable. */}
      {snapshot.proposal !== null && snapshot.planMode?.enabled === true && (
        <PlanCard controller={controller} proposal={snapshot.proposal} />
      )}
      <Composer
        controller={controller}
        asksKind={
          controller.isNew &&
          !isLiteView() &&
          hasPersistentChats(controller.client) &&
          !snapshot.entries.some(({ type }) => type === "message")
        }
        working={snapshot.working}
        pausedAt={snapshot.pausedAt}
        held={snapshot.held}
        starting={snapshot.phase !== "live" && !controller.takesEarly}
        live={snapshot.phase === "live"}
        closed={snapshot.phase === "ended"}
        model={model ?? kept?.model ?? null}
        role={model !== null ? role : (kept?.role ?? role)}
        roles={snapshot.roles}
        roleTrack={snapshot.roleTrack}
        onRoleTrackDone={hideRoleTrack}
        thinkingLevel={thinkingLevel ?? kept?.thinkingLevel ?? null}
        queue={snapshot.queue}
        going={snapshot.going}
        stopping={snapshot.stopping}
        activity={snapshot.activity}
        modelPickerOpen={modelPickerOpen}
        onModelPickerOpenChange={setModelPickerOpen}
        restore={restore}
        history={history}
        approval={approval}
        onHandle={keepComposer}
        agentsRunning={agentsRunning}
        agentsTotal={snapshot.agents.length + (snapshot.agentsUnread ?? 0)}
        onOpenAgents={openAgents}
        todos={snapshot.todos}
        planMode={snapshot.planMode}
        goal={snapshot.goal}
        widgets={snapshot.widgets}
      />
      {hub !== null && (
        <AgentHub
          controller={controller}
          agents={snapshot.agents}
          unread={snapshot.agentsUnread}
          selected={hub.selected}
          onSelect={(id) => controller.agentHub.open(id)}
          onClose={closeAgents}
        />
      )}
      {/* omp's Alt+M: the Models dialog, opened by the key or the palette. */}
      <ModelHub controller={controller} />
    </div>
  );
}
