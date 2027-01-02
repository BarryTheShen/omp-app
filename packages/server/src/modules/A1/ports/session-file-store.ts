import {
  type SessionFile as ContractSessionFile,
  type SubagentTranscript as ContractSubagentTranscript,
  FoundByName,
  fittingNames,
  OtherRunningChanged,
  SessionContinueChanged,
  SessionDeleteResult,
  type SessionEntryWindow,
  SessionFile,
  SessionFileChanged,
  SessionFilePath,
  SessionFileStore,
  SessionPauseChanged,
  SessionRunningChanged,
  SessionUsagePauseChanged,
  ThreadId,
} from "@omp-app/contracts";
import type { HelpersEvent } from "@omp-app/contracts/chat-host";
import type { PortRegistration } from "../../../registry/ports";
import type {
  SessionFile as InternalSessionFile,
  SubagentTranscript as InternalSubagentTranscript,
} from "../sessions";
import { sessionDisplayTitle } from "../sessions/title-card";
import type { A1PortContext } from "./context";
import { type A1EventBinding, assertNotAborted, createA1PortRegistration } from "./helper";

/** What several windows read at once bring together, in bytes, unless asked otherwise (`SessionEntryWindowsArgs`). */
const WINDOWS_BYTES = 256 * 1024;

function mapSubagent(transcript: InternalSubagentTranscript): ContractSubagentTranscript {
  return {
    key: transcript.key,
    agentId: transcript.agentId,
    parent: transcript.parent,
    sessionFile: transcript.sessionFile as ContractSubagentTranscript["sessionFile"],
    leafId: transcript.leafId,
    entryCount: transcript.entryCount,
    aborted: transcript.aborted,
    status: transcript.status,
    endedAt: transcript.endedAt,
    agent: transcript.agent,
    ...(transcript.reason === undefined ? {} : { reason: transcript.reason }),
    ...(transcript.recordedStatus === undefined
      ? {}
      : { recordedStatus: transcript.recordedStatus }),
  };
}

/**
 * One of the newest: with when it started, its description, and its end as its chat's host said it. Without the host's
 * word the description is the transcript's title, which the app's own programs give a helper; omp gives it none. A
 * transcript says what the subagent came to only a moment after the end, and is written once more minutes
 * later, as omp puts the subagent away. An end nobody told of, with none in the transcript: its omp's end cut it off.
 */
function mapNewest(
  transcript: InternalSubagentTranscript,
  end: HelpersEvent["ended"][number] | undefined,
): ContractSubagentTranscript {
  const startedAt = Date.parse(transcript.header?.timestamp ?? "");
  const description = end?.name ?? transcript.header?.title;
  const cameTo = end?.status ?? (transcript.status === "unknown" ? "aborted" : undefined);
  return {
    ...mapSubagent(transcript),
    ...(end === undefined ? {} : { endedAt: new Date(end.at).toISOString() }),
    ...(end === undefined || cameTo === undefined ? {} : { recordedStatus: cameTo }),
    ...(Number.isFinite(startedAt) ? { startedAt: new Date(startedAt).toISOString() } : {}),
    ...(description === undefined ? {} : { description }),
  };
}

/**
 * omp writes a fork's `parentSession` as a session id (for example `01a11405-b2e2-...`), and older
 * versions wrote the parent's file path. The contract holds a path: anything else is no parent
 * rather than a reason to refuse the whole list.
 */
function parentSessionPath(value: string | undefined): ContractSessionFile["parentSession"] {
  const parsed = SessionFilePath.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `asks`: the app wants to hear whose chat it is; one that does not would refuse the answer. */
export function mapSession(file: InternalSessionFile, asks?: boolean): ContractSessionFile {
  const title = file.title ?? null;
  return {
    id: file.id as ContractSessionFile["id"],
    sessionFile: file.sessionFile as ContractSessionFile["sessionFile"],
    ...(asks === true && file.harness !== undefined ? { harness: file.harness } : {}),
    version: file.version,
    title,
    displayTitle: title === null ? null : sessionDisplayTitle(title),
    firstPrompt: file.firstPrompt,
    cwd: file.cwd as ContractSessionFile["cwd"],
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
    parentSession: parentSessionPath(file.parentSession),
    messageCount: file.messageCount,
    assistantTurns: file.assistantTurns,
    sizeBytes: file.sizeBytes,
    status: file.status,
    liveness: file.liveness,
    ...(file.turn === undefined ? {} : { turn: file.turn }),
    subagents: file.subagents.map(mapSubagent),
    parseWarnings: file.parseWarnings.map((warning) => warning.message),
  };
}

/**
 * A chat's turn starting or settling changes what the list shows. The running-list events carry the process registry's
 * folder even before the chat has a file; the file event then tells clients to re-read that file when it exists.
 */
function sessionTurnBindings(context: A1PortContext): readonly A1EventBinding[] {
  const busy = context.processBusy;
  if (busy === undefined) return [];
  return [
    {
      event: "runningChanged",
      subscribe: (listener) =>
        busy.onBusyChange((threadId, isBusy) => {
          if (busy.harnessOf(threadId) !== undefined) return;
          const payload = SessionRunningChanged.safeParse({
            folder: busy.folderOf(threadId),
            id: threadId,
            busy: isBusy,
          });
          if (payload.success) listener(payload.data);
        }),
    },
    {
      event: "otherRunningChanged",
      subscribe: (listener) =>
        busy.onBusyChange((threadId, isBusy) => {
          const harness = busy.harnessOf(threadId);
          if (harness === undefined) return;
          const payload = OtherRunningChanged.safeParse({
            folder: busy.folderOf(threadId),
            id: threadId,
            busy: isBusy,
            harness,
          });
          if (payload.success) listener(payload.data);
        }),
    },
    {
      event: "changed",
      subscribe: (listener) =>
        busy.onBusyChange((threadId) => {
          context.sessionFileStore
            .findSession(threadId)
            .then((file) => {
              if (file === undefined) return;
              listener(
                SessionFileChanged.parse({
                  folder: file.cwd,
                  sessionFile: file.sessionFile,
                  id: threadId,
                  kind: "updated",
                }),
              );
            })
            .catch((error: unknown) => {
              context.logger?.warn("session.turn_unreadable", { message: String(error) });
            });
        }),
    },
  ];
}

/** A chat's pause starting or ending (omp's `/pause`, or its omp gone) changes the mark its row shows. */
function sessionPauseBindings(context: A1PortContext): readonly A1EventBinding[] {
  const pause = context.processPause;
  if (pause === undefined) return [];
  return [
    {
      event: "pauseChanged",
      subscribe: (listener) =>
        pause.onPauseChange((threadId, folder, pausedAt) => {
          const payload = SessionPauseChanged.safeParse({ folder, id: threadId, pausedAt });
          if (payload.success) listener(payload.data);
        }),
    },
  ];
}

/**
 * A chat its omp named, or named again (#2798), is published as updated, so clients read its file again for the title:
 * nothing else changes in the file then, and the list read it only when something else did.
 */
function sessionTitleBindings(context: A1PortContext): readonly A1EventBinding[] {
  const titles = context.processTitles;
  if (titles === undefined) return [];
  return [
    {
      event: "changed",
      subscribe: (listener) =>
        titles.onTitleChange((threadId) => {
          context.sessionFileStore
            .findSession(threadId)
            .then((file) => {
              if (file === undefined) return;
              listener(
                SessionFileChanged.parse({
                  folder: file.cwd,
                  sessionFile: file.sessionFile,
                  id: threadId,
                  kind: "updated",
                }),
              );
            })
            .catch((error: unknown) => {
              context.logger?.warn("session.title_unreadable", { message: String(error) });
            });
        }),
    },
  ];
}

/** A chat the app will continue after its usage limit, or no longer will (#2781), changes the time its row shows. */
function sessionContinueBindings(context: A1PortContext): readonly A1EventBinding[] {
  const continuing = context.processContinue;
  if (continuing === undefined) return [];
  return [
    {
      event: "continueChanged",
      subscribe: (listener) =>
        continuing.onContinueChange((threadId, folder, continuesAt) => {
          const payload = SessionContinueChanged.safeParse({ folder, id: threadId, continuesAt });
          if (payload.success) listener(payload.data);
        }),
    },
  ];
}

/** A chat marked or unmarked for the usage pause, or held or released by it (#2781 part 3), changes what its row shows. */
function sessionUsagePauseBindings(context: A1PortContext): readonly A1EventBinding[] {
  const usagePause = context.processUsagePause;
  if (usagePause === undefined) return [];
  return [
    {
      event: "usagePauseChanged",
      subscribe: (listener) =>
        usagePause.onUsagePauseChange((threadId, folder, percent, hold) => {
          const payload = SessionUsagePauseChanged.safeParse({
            folder,
            id: threadId,
            percent,
            hold,
          });
          if (payload.success) listener(payload.data);
        }),
    },
  ];
}

/**
 * A removal publishes on the `changed` stream too. The delete handler calls every listener this binding registers, the
 * same way the turn bindings publish `updated` from the process registry.
 */
function removalBinding(listeners: Set<(payload: unknown) => void>): A1EventBinding {
  return {
    event: "changed",
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * A chat whose cached listing facts were stale is read again in the background, and then published as updated, so clients
 * read it again. A background read or write that failed is logged; the listing carries on without it.
 */
function refreshBinding(context: A1PortContext): A1EventBinding {
  return {
    event: "changed",
    subscribe: (listener) =>
      context.sessionFileStore.onBackground((event) => {
        if (event.kind === "failed") {
          context.logger?.warn("sessions.refresh_failed", {
            message: event.message,
            ...(event.sessionFile === undefined ? {} : { session_file: event.sessionFile }),
          });
          return;
        }
        const change = SessionFileChanged.safeParse({
          folder: event.cwd,
          sessionFile: event.sessionFile,
          id: event.id,
          kind: "updated",
        });
        if (change.success) listener(change.data);
      }),
  };
}

/** The pinned chats' ids; none when the pins cannot be read, which their own list says: the chats are listed all the same. */
async function pinnedIds(context: A1PortContext): Promise<ReadonlySet<string>> {
  const listed = await context.sessionPinStore.list().catch(() => undefined);
  return new Set(listed?.pins.map((pin) => pin.sessionId));
}

export function createSessionFileStoreRegistration(context: A1PortContext): PortRegistration {
  const removals = new Set<(payload: unknown) => void>();
  return createA1PortRegistration(
    SessionFileStore,
    {
      listSessions: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        const { withPinned, withoutSubagents, ...page } = args;
        const asks = args.harnesses;
        const result = await context.sessionFileStore.listSessions({
          ...page,
          ...(withPinned === true ? { also: await pinnedIds(context) } : {}),
        });
        let skipped = 0;
        let firstProblem: string | undefined;
        const fitting = (files: readonly InternalSessionFile[]): ContractSessionFile[] =>
          files.flatMap((file) => {
            // One chat that does not fit the contract must not empty the whole list.
            const mapped = SessionFile.safeParse(
              mapSession(withoutSubagents === true ? { ...file, subagents: [] } : file, asks),
            );
            if (mapped.success) return [mapped.data];
            skipped += 1;
            const issue = mapped.error.issues[0];
            firstProblem ??=
              issue === undefined ? "invalid" : `${issue.path.join(".")}: ${issue.message}`;
            return [];
          });
        const sessions = fitting(result.sessions);
        const pinned = fitting(result.also);
        if (skipped > 0) {
          context.logger?.warn("sessions.skipped", { count: skipped, first_problem: firstProblem });
        }
        return {
          sessions,
          nextCursor: result.nextCursor,
          // (Without `harnesses` the store lists omp's alone, which name none.)
          running: result.running.map(({ id, harness }) => ({
            id: ThreadId.parse(id),
            folder: args.folder,
            ...(harness === undefined ? {} : { harness }),
          })),
          ...(withPinned === true ? { pinned } : {}),
        };
      },
      named: async ({ typed, limit }, handlerContext) => {
        assertNotAborted(handlerContext);
        const chats = fittingNames(
          await context.sessionFileStore.names(),
          typed,
          (chat) => chat.name,
        );
        return {
          chats: chats.slice(0, limit).flatMap(({ id, name, ...at }) => {
            const chat = FoundByName.safeParse({ id, name, at }).data;
            return chat === undefined ? [] : [chat];
          }),
        };
      },
      listFolders: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        const result = await context.sessionFileStore.listFolders(args);
        return {
          folders: [...result.folders] as ContractSessionFile["cwd"][],
          nextCursor: result.nextCursor,
        };
      },
      readSession: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return mapSession(await context.sessionFileStore.readSession(args), args.harnesses);
      },
      readSessionRow: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return mapSession(await context.sessionFileStore.readSessionRow(args), args.harnesses);
      },
      listSubagents: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        const result = await context.sessionFileStore.listSubagents(args);
        const sessionFile = result.sessionFile as ContractSessionFile["sessionFile"];
        if (result.total === undefined)
          return { sessionFile, transcripts: result.transcripts.map(mapSubagent) };
        const ends = context.helperEnds?.(args.sessionFile);
        return {
          sessionFile,
          transcripts: result.transcripts.map((each) => mapNewest(each, ends?.get(each.agentId))),
          total: result.total,
        };
      },
      readSubagent: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        const page = await context.sessionFileStore.readSubagent(args);
        return { ...page, sessionFile: page.sessionFile as ContractSessionFile["sessionFile"] };
      },
      readEntryWindow: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return context.sessionFileStore.readEntryWindow(args);
      },
      readEntryWindows: async (args, handlerContext) => {
        const windows: (SessionEntryWindow | null)[] = [];
        let left = args.maxBytes ?? WINDOWS_BYTES;
        for (const each of args.windows) {
          assertNotAborted(handlerContext);
          // A file gone or damaged leaves out its own window, not the other chats'.
          const window =
            left <= 0
              ? null
              : await context.sessionFileStore.readEntryWindow(each).catch(() => null);
          if (window !== null) left -= JSON.stringify(window.entries).length;
          windows.push(window);
        }
        return { windows };
      },
      readEntryOutput: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return context.sessionFileStore.readEntryOutput(args);
      },
      deleteSession: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        const deleted = await context.sessionFileStore.deleteSession(args, {
          connectionId: handlerContext.connectionId,
        });
        if (deleted.artifactsKept !== undefined) {
          context.logger?.warn("sessions.artifacts_kept", { path: deleted.artifactsKept });
        }
        const change = SessionFileChanged.parse({
          folder: args.folder,
          sessionFile: deleted.sessionFile,
          id: deleted.id,
          kind: "removed",
        });
        for (const listener of removals) listener(change);
        return SessionDeleteResult.parse({
          id: deleted.id,
          sessionFile: deleted.sessionFile,
          removed: true,
        });
      },
      listPaused: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return { chats: [...(context.processPause?.pausedIn(args.folder) ?? [])] };
      },
      listContinuing: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return { chats: [...(context.processContinue?.continuingIn(args.folder) ?? [])] };
      },
      listUsagePauses: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return { chats: [...(context.processUsagePause?.usagePausesIn(args.folder) ?? [])] };
      },
    },
    context.publish,
    [
      ...sessionTurnBindings(context),
      ...sessionPauseBindings(context),
      ...sessionTitleBindings(context),
      ...sessionContinueBindings(context),
      ...sessionUsagePauseBindings(context),
      removalBinding(removals),
      refreshBinding(context),
    ],
    context.watchStreamActivity,
  );
}
