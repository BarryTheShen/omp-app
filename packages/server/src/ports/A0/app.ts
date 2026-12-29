import { dirname } from "node:path";
import {
  AppFailure,
  AppHealth,
  AppPort,
  AppServerInfo,
  type AppUpdateProgress,
  type AppUpdates,
  type AppUpdatesArgs,
  CapabilityMap,
  type ClientErrorReport,
  type ClientLogReport,
  type ClientLogSaved,
  type ClientTraceReport,
  type DebugReport,
  type EventsReport,
  type GoesBackTo,
  OMP_UPDATE_HOURS,
  OMP_UPDATE_NIGHTS,
  type OmpUpdates,
  type ReadReport,
  type SetOmpUpdatesArgs,
  type ShownAnswer,
  type ShownReport,
  type TimesReport,
  type UpdateAppArgs,
  UsableModels,
} from "@omp-app/contracts";
import { probeEvents, probeTraces } from "../../alerts";
import { truncate } from "../../logging";
import { fileWatchMessage } from "../../modules/A1/fs/file-watch-registry";
import type { PortHandlerContext, PortRegistration } from "../../registry/ports";
import { behindOf } from "../../shown-check";
import { saveClientLog } from "./client-logs";
import type { A0PortContext } from "./context";
import {
  type OmpUpdateFiles,
  readOmpUpdates,
  requestOmpUpdate,
  setOmpUpdates,
} from "./omp-updates";

/**
 * The health the page reads: the start-up checks, and the watched files the app cannot see changes for right now.
 * When the checks passed, a watch that cannot be opened makes the app degraded, not unavailable.
 */
export function currentHealth(context: Pick<A0PortContext, "health" | "fileWatch">): AppHealth {
  const base = context.health;
  if (base.status !== "ok" || context.fileWatch === undefined) return base;
  const watching = context.fileWatch.snapshot();
  if (watching.state === "ok") return base;
  return { status: "degraded", detail: fileWatchMessage(watching), code: "watch_limited" };
}

/** A page stuck in a loop must not fill the log: at most this many reports a minute are written. */
const CLIENT_ERRORS_PER_MINUTE = 30;
const MINUTE_MS = 60_000;
const MOST_EVENTS_REMEMBERED = 2_000;

/**
 * The events of a report that were not told before: a device sends a report again when its link closed before the answer
 * (`packages/client/src/times.ts`), and it may have come here all the same. An event is known by when it began and what
 * it was.
 */
function newEvents(): (report: EventsReport) => EventsReport["events"] {
  const told = new Set<string>();
  return ({ device, events }) =>
    events.filter(({ at, type, name, ms, px }) => {
      if (at === undefined) return true;
      const key = JSON.stringify([device, at, type, name, ms, px]);
      if (told.has(key)) return false;
      told.add(key);
      for (const oldest of told) {
        if (told.size <= MOST_EVENTS_REMEMBERED) break;
        told.delete(oldest);
      }
      return true;
    });
}

/** A run with no update job's files (a test, a dev run): updates read as on, the usual schedule, nothing asked or done. */
const NO_JOB: OmpUpdates = {
  enabled: true,
  schedule: { everyNights: OMP_UPDATE_NIGHTS.usual, installHour: OMP_UPDATE_HOURS.usual },
  request: null,
  job: null,
};

function updateFiles(context: A0PortContext): OmpUpdateFiles {
  if (context.ompUpdates === undefined) {
    throw new AppFailure({
      code: "unavailable",
      message: "This run of the app keeps no setting for omp updates.",
      retryable: false,
    });
  }
  return context.ompUpdates;
}

export function createAppPortRegistration(context: A0PortContext): PortRegistration {
  let windowStart = 0;
  let written = 0;
  let dropped = 0;
  const unheard = newEvents();
  const logTrace = (report: ClientTraceReport): void => {
    const fields: Record<string, string | number | readonly (string | number)[]> = {
      gaps: report.gaps,
      supported: report.supported,
    };
    for (const [name, value] of Object.entries(report.marks)) fields[`mark_${name}`] = value;
    context.logger?.info("trace", fields);
  };
  return {
    port: AppPort,
    context,
    handlers: {
      serverInfo: (_args: unknown, _call: PortHandlerContext): AppServerInfo =>
        AppServerInfo.parse(context.serverInfo),
      capabilities: (_args: unknown, _call: PortHandlerContext) =>
        CapabilityMap.parse(context.capabilities),
      health: (_args: unknown, _call: PortHandlerContext): AppHealth =>
        AppHealth.parse(currentHealth(context)),
      usableModels: async (_args: unknown, _call: PortHandlerContext) =>
        UsableModels.parse({ models: [...((await context.usableModels?.()) ?? [])] }),
      ompUpdates: async (_args: unknown, _call: PortHandlerContext): Promise<OmpUpdates> =>
        context.ompUpdates === undefined ? NO_JOB : await readOmpUpdates(context.ompUpdates),
      setOmpUpdates: async (args: unknown, _call: PortHandlerContext): Promise<OmpUpdates> => {
        const change = args as SetOmpUpdatesArgs;
        const after = await setOmpUpdates(updateFiles(context), change);
        context.logger?.info("omp_updates.set", { ...change });
        return after;
      },
      requestOmpUpdate: async (_args: unknown, _call: PortHandlerContext): Promise<OmpUpdates> => {
        const after = await requestOmpUpdate(updateFiles(context), new Date());
        context.logger?.info("omp_updates.requested", { at: after.request?.at ?? "taken" });
        return after;
      },
      appUpdates: async (args: unknown, _call: PortHandlerContext): Promise<AppUpdates> =>
        context.appUpdates === undefined
          ? {
              installed: context.serverInfo.serverVersion,
              latest: null,
              checkedAt: null,
              install: { possible: false, reason: "This run of the app does not update itself." },
              job: null,
              last: null,
            }
          : await context.appUpdates.read(args as AppUpdatesArgs),
      updateApp: async (args: unknown, _call: PortHandlerContext): Promise<AppUpdates> => {
        const { version } = args as UpdateAppArgs;
        if (context.appUpdates === undefined) {
          throw new AppFailure({
            code: "unavailable",
            message: "This run of the app does not update itself.",
            retryable: false,
          });
        }
        const after = await context.appUpdates.update(version);
        context.logger?.info("app_update.started", { from: after.installed, to: version });
        return after;
      },
      appUpdateProgress: (_args: unknown, _call: PortHandlerContext): AppUpdateProgress | null =>
        context.appUpdates?.progress() ?? null,
      goesBackTo: async (): Promise<GoesBackTo | null> =>
        (await context.appUpdates?.goesBackTo()) ?? null,
      reportClientError: (args: unknown, _call: PortHandlerContext): null => {
        const report = args as ClientErrorReport;
        const now = Date.now();
        if (now - windowStart >= MINUTE_MS) {
          if (dropped > 0) context.logger?.warn("client.error.suppressed", { count: dropped });
          windowStart = now;
          written = 0;
          dropped = 0;
        }
        if (written >= CLIENT_ERRORS_PER_MINUTE) {
          dropped += 1;
          return null;
        }
        written += 1;
        if (report.kind !== "console")
          context.alerts?.clientError(report.page ?? "a page", report.message);
        context.logger?.warn("client.error", {
          kind: report.kind,
          message: truncate(report.message, 500),
          stack: report.stack === undefined ? undefined : truncate(report.stack, 2_000),
          page: report.page,
        });
        return null;
      },
      reportClientTrace: (args: unknown, _call: PortHandlerContext): null => {
        const report = args as ClientTraceReport;
        logTrace(report);
        // A chat open's steps, or one not live within its wait, for the slow-load alarm; tagged with the device's kind.
        const [what, ...device] = report.supported;
        if (what === "chat-open" || what === "chat-open-stuck")
          context.alerts?.opened(
            device.join("-") || "a device",
            report.marks,
            what !== "chat-open",
          );
        // A lost link and its return (`link`, cause, then the device's kind and engine, then how it came back).
        if (what === "link") {
          const [cause, kind, engine] = device;
          if (cause !== undefined)
            context.alerts?.linked(
              [kind, engine].filter(Boolean).join("-") || "a device",
              cause,
              report.marks,
            );
        }
        return null;
      },
      reportTimes: (args: unknown, _call: PortHandlerContext): null => {
        const report = args as TimesReport;
        // An app that tells what its person noticed has told a slow call there, if it kept them waiting.
        if (context.moments?.knows(report.device) !== true) {
          context.alerts?.calls(report.device, report.calls);
          context.alerts?.sends(report.device, report.sends);
        }
        context.netLog?.device(report.device, report.calls, report.sends);
        return null;
      },
      reportEvents: (args: unknown, call: PortHandlerContext): null => {
        const report = { ...(args as EventsReport), events: unheard(args as EventsReport) };
        context.netLog?.waits(report.device, report.events);
        if (report.app !== undefined) context.appHeard?.(call.connectionId, report.app);
        // An app that keeps no recording says neither its version nor its use: its events are told as they were.
        if (context.moments === undefined || report.useMs === undefined) {
          context.alerts?.events(report.device, report.events);
          return null;
        }
        const owner = context.netLog?.ownerOf(call.connectionId.slice(0, 8));
        context.moments.add(report, owner?.device ?? null, {
          answer: (id, kind) =>
            owner === undefined ? undefined : context.netLog?.answerTo(owner, id, kind),
          path: (at) => (owner === undefined ? undefined : context.netLog?.pathAt(owner, at)),
        });
        for (const trace of report.traces ?? []) logTrace(trace);
        return null;
      },
      reportShown: (args: unknown, call: PortHandlerContext): ShownAnswer => {
        const behind = behindOf(
          args as ShownReport,
          context.replay,
          (stream) => context.links?.placeOf(call.connectionId, stream),
          Date.now(),
        );
        const { device, chats } = args as ShownReport;
        context.links?.show(chats);
        for (const { threadId, where, by, ms } of context.links?.news(call.connectionId, behind) ??
          []) {
          const chat = threadId.slice(0, 8);
          const id = call.connectionId.slice(0, 8);
          context.logger?.warn("shown.behind", { id, device, chat, where, by, ms });
          context.alerts?.events(device, [
            { type: "wait", name: `chat behind: ${where}`, ms, at: Date.now() },
          ]);
        }
        return { behind };
      },
      reportRead: (args: unknown): null => {
        context.readChats?.report(args as ReadReport);
        return null;
      },
      restLink: (args: unknown, call: PortHandlerContext): null => {
        const { resting } = args as { resting: boolean };
        context.resting?.set(call.connectionId, resting);
        context.logger?.info("connection.rest", { id: call.connectionId.slice(0, 8), resting });
        return null;
      },
      // An app's own log, handed in by its person: kept beside the server's log, so it is read with it.
      reportClientLog: async (args: unknown, call: PortHandlerContext): Promise<ClientLogSaved> => {
        const logFile = context.serverInfo.logFile;
        if (logFile === undefined) {
          throw new AppFailure({
            code: "unavailable",
            message: "The server keeps no log in this run of the app.",
            retryable: false,
          });
        }
        const report = args as ClientLogReport;
        const saved = await saveClientLog(dirname(logFile), report, new Date());
        // The desktop app's lag spikes, freezes, scrolls and typing are lines of its log: they count in the alarm too,
        // as do its lost links and chat opens. One that tells its moments itself (`reportEvents`) has told them already.
        if (context.moments?.knows(report.client) !== true) {
          context.alerts?.events(report.client, probeEvents(report.text));
          const { links, opens } = probeTraces(report.text);
          for (const link of links) context.alerts?.linked(report.client, link.cause, link.marks);
          for (const open of opens) context.alerts?.opened(report.client, open.marks, open.stuck);
        }
        context.logger?.info("client.log", {
          client: report.client,
          version: report.version,
          file: saved.fileName,
          connection: call.connectionId,
        });
        return saved;
      },
      debugReport: async (_args: unknown, _call: PortHandlerContext): Promise<DebugReport> => {
        if (context.debugReport === undefined) {
          throw new AppFailure({
            code: "unavailable",
            message: "The debug log is off in this run of the app.",
            retryable: false,
          });
        }
        return await context.debugReport();
      },
    },
  };
}
