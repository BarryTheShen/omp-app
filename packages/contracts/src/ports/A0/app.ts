/** The app-level server information, capabilities and health contract. */
import { z } from "zod";
import { CapabilityMap } from "../../core/capabilities";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { FolderPath, ThreadId } from "../../core/ids";

export const AppServerInfo = z
  .object({
    /** Changes whenever the server process restarts; stream sequence numbers restart with it. */
    instanceId: z.string().min(1),
    serverVersion: z.string().min(1),
    /** Folder from which the app server was launched; the browser uses it as its initial workspace. */
    launchFolder: FolderPath,
    /** The omp release the server runs; null without omp. */
    omp: z.object({ version: z.string().min(1) }).nullable(),
    /** Where the app writes its debug log; absent when the app runs without one. */
    logFile: z.string().min(1).optional(),
  })
  .strict();
export type AppServerInfo = z.infer<typeof AppServerInfo>;

export const AppHealthStatus = z.enum(["ok", "degraded", "unhealthy"]);
export type AppHealthStatus = z.infer<typeof AppHealthStatus>;

export const AppHealth = z
  .object({
    status: AppHealthStatus,
    detail: z.string().optional(),
    /** Set when the page can say what to do: `no_model` (omp has no model to chat with), `watch_limited` (watched files cannot be watched right now). */
    code: z.enum(["no_model", "watch_limited"]).optional(),
  })
  .strict();
export type AppHealth = z.infer<typeof AppHealth>;

const EmptyArgs = z.object({}).strict();

/** An error the browser reports so it lands in the app's debug log (never prompts or file contents). */
export const ClientErrorReport = z
  .object({
    /** Where it came from: an uncaught error, an unhandled rejection, a console error, or a failed render. */
    kind: z.enum(["error", "unhandledrejection", "console", "render"]),
    message: z.string().max(2_000),
    stack: z.string().max(8_000).optional(),
    /** The page address without its fragment or query (the launch link's token lives there). */
    page: z.string().max(300).optional(),
  })
  .strict();
export type ClientErrorReport = z.infer<typeof ClientErrorReport>;

/** An opt-in browser performance trace: names, durations and supported observer types only. */
export const ClientTraceReport = z
  .object({
    marks: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), z.number().finite().nonnegative()),
    gaps: z.array(z.number().finite().nonnegative()).max(200),
    supported: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)).max(100),
  })
  .strict();
export type ClientTraceReport = z.infer<typeof ClientTraceReport>;

/**
 * What a device timed since its last report (the slow-load and lost-send alarm): its calls by kind
 * (`<port>.<method>`, `:<omp method>` for a chat request), and the sends it watched until they showed (`ms` null: they
 * never did within its wait). `device` says which kind of device: `browser-gecko`, `desktop-webkit`, `iphone`,
 * `omp-desktop`.
 */
export const TimesReport = z
  .object({
    device: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
    calls: z
      .array(
        z
          .object({
            kind: z.string().regex(/^[A-Za-z0-9_.:/-]{1,120}$/),
            n: z.int().positive(),
            totalMs: z.number().finite().nonnegative(),
            maxMs: z.number().finite().nonnegative(),
          })
          .strict(),
      )
      .max(400),
    sends: z
      .array(
        z
          .object({
            kind: z.string().regex(/^[a-z][a-z ]{0,39}$/),
            ms: z.number().finite().nonnegative().nullable(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export type TimesReport = z.infer<typeof TimesReport>;

/**
 * How far each chat on an app's screen is, said every few seconds while its person can see it: the owner looked at a
 * chat that had stopped updating, and nothing had noticed (Dec 22). Event numbers of the chat's stream only.
 */
export const ShownReport = z.strictObject({
  /** The device's kind, as in its times (`browser-gecko`, `iphone`). */
  device: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  chats: z
    .array(
      z.strictObject({
        threadId: ThreadId,
        /** The newest event that is on the screen; 0 before any. */
        shown: z.int().nonnegative(),
        /** The newest event that reached the app. */
        arrived: z.int().nonnegative(),
      }),
    )
    .min(1)
    .max(16),
});
export type ShownReport = z.infer<typeof ShownReport>;

/**
 * Where the first event a chat does not show is: still on the server, as the link is full (`waiting`); on its way
 * (`on-the-way`); never sent, as the server does not take the app for following the chat (`not-followed`); delivered to
 * the device but not to the app's chat (`lost`); in the app but not on its screen (`not-drawn`).
 */
export const ShownWhere = z.enum(["waiting", "on-the-way", "not-followed", "lost", "not-drawn"]);
export type ShownWhere = z.infer<typeof ShownWhere>;

/** The chats that are behind: by how many events, and for how long the first of those has been missing. */
export const ShownAnswer = z.strictObject({
  behind: z.array(
    z.strictObject({
      threadId: ThreadId,
      where: ShownWhere,
      by: z.int().positive(),
      ms: z.int().nonnegative(),
    }),
  ),
});
export type ShownAnswer = z.infer<typeof ShownAnswer>;

/** A chat at rest that this device's person has before them, and its newest event on the screen. */
export const ReadReport = z.strictObject({ threadId: ThreadId, shown: z.int().nonnegative() });
export type ReadReport = z.infer<typeof ReadReport>;

/** The steps one moment's recording carries at most. */
export const MOST_MOMENT_STEPS = 48;

/**
 * One thing an app did around a moment its person could notice, from the recording it keeps of its last minute: that a
 * moment was slow says nothing of why it was. Names, times and sizes only: never anything typed or shown.
 */
export const MomentStep = z
  .object({
    /** When it began, in ms from the moment's start: negative before it. */
    at: z.int(),
    /** `answer A0.threads.list`, `news A0.chatSession.event:message_update`, `drew chat`, `tap`, `ping`. */
    what: z.string().min(1).max(120),
    /** How long it held the app: nothing was drawn or answered meanwhile. */
    ms: z.int().nonnegative().optional(),
    /** How long it was waited for: an answer since its call, a ping since it went out. */
    took: z.int().nonnegative().optional(),
    /** How much text came, in KB. */
    kb: z.number().nonnegative().optional(),
    /** How many rows or entries it handled. */
    n: z.int().nonnegative().optional(),
    /** How often it ran, when that was several times in a row. */
    times: z.int().positive().optional(),
    /** An answer's call: the server knows how long it worked on it. */
    call: z.string().max(40).optional(),
  })
  .strict();
export type MomentStep = z.infer<typeof MomentStep>;

/**
 * What a device saw of its own smoothness: a lag spike (`hitch`, the window held `ms`) or a freeze (2 s or more, with
 * `where` it was stuck), a scroll's frames, a run of typing (key to frame), a rage or dead click on a control (`name`),
 * a crash, something that moved by itself (`jump`, `px` far). `doing` names what was going on meanwhile (`scroll`,
 * `typing`, `chat-update`, …) and how often, from an app that keeps no recording. Names, counts and times only: never
 * anything typed or shown.
 */
export const DeviceEvent = z
  .object({
    /**
     * `wait`: something the person saw waiting (a panel's "Reading…", a list not there yet) until it showed: `name` says
     * what (`usage:this-chat`), `ms` how long; a name ending in ` (left)` was left before it showed.
     * `misfit`: something on a screen that stood still did not fit: `name` says what is wrong and where, by the app's own
     * names (`cut: composer › button`), `px` how much of it is missing. Told once a day for each such place.
     */
    type: z.enum([
      "hitch",
      "freeze",
      "scroll",
      "typing",
      "rage-click",
      "dead-click",
      "crash",
      "wait",
      "jump",
      "misfit",
    ]),
    ms: z.number().finite().nonnegative().optional(),
    doing: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), z.int().nonnegative()).optional(),
    where: z.union([z.string().max(300), z.array(z.string().max(200)).max(8)]).optional(),
    frames: z.int().nonnegative().optional(),
    worstMs: z.number().finite().nonnegative().optional(),
    slowFrames: z.int().nonnegative().optional(),
    keys: z.int().nonnegative().optional(),
    meanMs: z.number().finite().nonnegative().optional(),
    name: z.string().max(120).optional(),
    /** The screen it happened on (`chat`, `workbench`, `settings`, …). */
    screen: z.string().max(40).optional(),
    /** How far it moved (`jump`), or how much of it is missing (`misfit`). */
    px: z.int().nonnegative().optional(),
    /** How big the file was that was waited for (`wait`: a download). */
    kb: z.int().nonnegative().optional(),
    /** When it began, by the device's clock (ms since 1970). */
    at: z.number().finite().nonnegative().optional(),
    /** The chat it happened in. */
    chat: z.string().max(64).optional(),
    /** What the app did from a few seconds before it began to its end. */
    steps: z.array(MomentStep).max(MOST_MOMENT_STEPS).optional(),
  })
  .strict();
export type DeviceEvent = z.infer<typeof DeviceEvent>;

/** The lines past which a person notices, the same on every platform. */
export const NOTICED = {
  /** The app held this long is a lag spike; this long, a freeze. */
  hitchMs: 200,
  freezeMs: 2_000,
  /** A scroll with a gap between frames longer than this, or more than this share of its frames late, is rough. */
  scrollGapMs: 100,
  scrollSlowShare: 0.25,
  /** Typing whose slowest key took longer than this to show is slow. */
  typingMs: 150,
  /** Something waited for longer than this is slow. */
  waitMs: 1_000,
  /** A download may take this much longer for each KB of the file: half a megabyte a second. */
  waitMsPerKb: 2,
} as const;

/** Whether an event is past its line, so a person could have noticed it: a device sends those with their recording. */
export function pastLine(event: DeviceEvent): boolean {
  switch (event.type) {
    case "hitch":
      return (event.ms ?? 0) >= NOTICED.hitchMs;
    case "wait":
      return (event.ms ?? 0) > NOTICED.waitMs + (event.kb ?? 0) * NOTICED.waitMsPerKb;
    case "typing":
      return (event.worstMs ?? 0) > NOTICED.typingMs;
    case "scroll": {
      const frames = event.frames ?? 0;
      return (
        frames > 0 &&
        ((event.worstMs ?? 0) > NOTICED.scrollGapMs ||
          (event.slowFrames ?? 0) / frames > NOTICED.scrollSlowShare)
      );
    }
    default:
      return true;
  }
}

/**
 * Answered with nothing, to anyone who can reach the app: a device times it beside its own link, to tell a slow network
 * from an app in its own way (Dec 22).
 */
export const PING_PATH = "/ping";

/** A device's smoothness events since its last report (at most 60 a minute); `device` as in `TimesReport`. */
export const EventsReport = z
  .object({
    device: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
    events: z.array(DeviceEvent).max(60),
    /** The app's version, and its update's: whether a change helped shows by it. */
    app: z.string().max(80).optional(),
    /** How long the person used the app since its last report: in front, on a computer with input in the last 2 minutes. */
    useMs: z.int().nonnegative().optional(),
    /** Traces the app kept until now: one request for all of them, not one each. */
    traces: z.array(ClientTraceReport).max(60).optional(),
  })
  .strict();
export type EventsReport = z.infer<typeof EventsReport>;

/** The most of an app's own log one report carries (an app frame is 1 MiB). */
export const MAX_CLIENT_LOG_CHARS = 256 * 1024;

/**
 * An app's own log, handed in when its person asks (the desktop app's "Send the app's log"): the server keeps it as a
 * file beside its own log, so whoever reads the server's log reads it too.
 */
export const ClientLogReport = z
  .object({
    /** The app that sends it, as a file name's start: `omp-desktop`. */
    client: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
    version: z.string().max(64),
    text: z.string().max(MAX_CLIENT_LOG_CHARS),
  })
  .strict();
export type ClientLogReport = z.infer<typeof ClientLogReport>;

/** Where the server kept a log handed in: the file's name, in `client-logs/` beside the server's log. */
export const ClientLogSaved = z.object({ fileName: z.string().min(1) }).strict();
export type ClientLogSaved = z.infer<typeof ClientLogSaved>;

/** The debug log as one text file the browser can save and a person can attach to a bug report. */
export const DebugReport = z.object({ fileName: z.string().min(1), text: z.string() }).strict();
export type DebugReport = z.infer<typeof DebugReport>;

/** A model omp can use now (listed by `omp models --json`), named as omp names it: provider and model id. */
export const UsableModel = z
  .object({ provider: z.string().min(1), modelId: z.string().min(1), name: z.string() })
  .strict();
export type UsableModel = z.infer<typeof UsableModel>;

export const UsableModels = z.object({ models: z.array(UsableModel) }).strict();
export type UsableModels = z.infer<typeof UsableModels>;

/**
 * What a job that updates omp beside the app last said (`<app data>/omp-update.json`, which the job writes after every
 * night and the app only reads): when it last ran and what it came to, what it is doing now, a new omp ready for the app
 * to move to, and why updates stopped, when they did.
 */
export const OmpUpdateJob = z
  .object({
    lastNight: z.object({ at: z.string().min(1), result: z.string().min(1) }).strict(),
    /** What the job is doing now, while a run that may take long goes on (an Update now testing a new omp). */
    running: z.string().min(1).optional(),
    /** A new omp, released and checked: the job moves the app to it at the install hour. */
    pending: z.string().min(1).optional(),
    /** The pending omp came from Update now: it installs at the install hour even while automatic updates are off. */
    byRequest: z.literal(true).optional(),
    /** Why updates stopped until someone looks. */
    blocked: z.string().min(1).optional(),
  })
  .strict();
export type OmpUpdateJob = z.infer<typeof OmpUpdateJob>;

/** How often the job looks for a new omp, in nights (1 is every night). */
export const OMP_UPDATE_NIGHTS = { least: 1, most: 14, usual: 3 } as const;
/** The hour (local, 0-23) from which the job may install a new omp, for two hours; the latest lets it end by 23:00. */
export const OMP_UPDATE_HOURS = { least: 0, most: 21, usual: 3 } as const;

/** When the job looks for a new omp and when it installs one (`<app data>/omp-update-settings.json`). */
export const OmpUpdateSchedule = z
  .object({
    everyNights: z.number().int().min(OMP_UPDATE_NIGHTS.least).max(OMP_UPDATE_NIGHTS.most),
    installHour: z.number().int().min(OMP_UPDATE_HOURS.least).max(OMP_UPDATE_HOURS.most),
  })
  .strict();
export type OmpUpdateSchedule = z.infer<typeof OmpUpdateSchedule>;

/**
 * Settings → App → omp: whether automatic omp updates are on and when they run (`<app data>/omp-update-settings.json`,
 * which only the app writes), an Update now that waits for the job to take it (`<app data>/omp-update-request.json`),
 * and the job's last word; `job` is null where no such job has run.
 */
export const OmpUpdates = z
  .object({
    enabled: z.boolean(),
    schedule: OmpUpdateSchedule,
    request: z
      .object({ at: z.string().min(1) })
      .strict()
      .nullable(),
    job: OmpUpdateJob.nullable(),
  })
  .strict();
export type OmpUpdates = z.infer<typeof OmpUpdates>;

/** A change to the settings: any of them, at least one. */
export const SetOmpUpdatesArgs = z
  .object({
    enabled: z.boolean().optional(),
    everyNights: OmpUpdateSchedule.shape.everyNights.optional(),
    installHour: OmpUpdateSchedule.shape.installHour.optional(),
  })
  .strict()
  .refine((args) => Object.keys(args).length > 0, { message: "Select a setting to change." });
export type SetOmpUpdatesArgs = z.infer<typeof SetOmpUpdatesArgs>;

/** Where omp-app's releases are published: `<this>/download/v<version>/<file>`. */
export const APP_RELEASES = "https://github.com/BarryTheShen/omp-app/releases";

/** A release of omp-app as its version says it: three numbers (`0.3.1684`). */
export const AppVersion = z
  .string()
  .regex(/^\d+\.\d+\.\d+$/, "Enter a version with three numbers, for example 0.3.1684.");

/** Whether release `a` is newer than release `b` (three numbers each). */
export function isNewerRelease(a: string, b: string): boolean {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/**
 * Settings → App → omp-app's updates: the release the server runs and the newest one published, whether this server can
 * install one itself (and why not, with the command to run instead), an update under way or the last one that failed,
 * and the update that brought this release (its Go back).
 */
export const AppUpdates = z
  .object({
    installed: z.string().min(1),
    /** The newest release published; null until a check succeeded. */
    latest: z
      .object({ version: AppVersion, at: z.string().min(1) })
      .strict()
      .nullable(),
    /** When the newest release was last looked for; null before the first look. */
    checkedAt: z.string().min(1).nullable(),
    /** Why the last look failed, while it did. */
    checkProblem: z.string().min(1).optional(),
    install: z.discriminatedUnion("possible", [
      z.object({ possible: z.literal(true) }).strict(),
      z
        .object({
          possible: z.literal(false),
          reason: z.string().min(1),
          /** What to run on the server's computer instead, when there is such a command. */
          command: z.string().min(1).optional(),
        })
        .strict(),
    ]),
    /** An update this server started, while it goes on, or the last one that did not install. */
    job: z
      .object({
        version: AppVersion,
        step: z.enum(["downloading", "installing", "failed"]),
        at: z.string().min(1),
        detail: z.string().min(1).optional(),
      })
      .strict()
      .nullable(),
    /** The update that brought the release running now: Go back installs `from`. */
    last: z
      .object({ from: AppVersion, to: AppVersion, at: z.string().min(1) })
      .strict()
      .nullable(),
  })
  .strict();
export type AppUpdates = z.infer<typeof AppUpdates>;

export const AppUpdatesArgs = z
  .object({
    /** Look for a newer release now, not only when the last look is an hour old. */
    check: z.boolean().optional(),
  })
  .strict();
export type AppUpdatesArgs = z.infer<typeof AppUpdatesArgs>;

export const UpdateAppArgs = z.object({ version: AppVersion }).strict();
export type UpdateAppArgs = z.infer<typeof UpdateAppArgs>;

/**
 * How far the update this server started has gone: its step, and its package's bytes received so far of how many (null
 * when the download did not say). A method of its own, not a field of `AppUpdates`: clients check answers strictly, so
 * a new field there would break the ones built before it.
 */
export const AppUpdateProgress = z
  .object({
    version: AppVersion,
    step: z.enum(["downloading", "installing", "failed"]),
    received: z.number().int().nonnegative(),
    total: z.number().int().positive().nullable(),
  })
  .strict();
export type AppUpdateProgress = z.infer<typeof AppUpdateProgress>;

/**
 * Where Go back goes when the release from before the last update (`AppUpdates.last`) is not the one: `last.from` names
 * `to` too then, and `why` says it to the person. A method of its own for the same reason as `AppUpdateProgress`.
 */
export const GoesBackTo = z.object({ to: AppVersion, why: z.string().min(1) }).strict();
export type GoesBackTo = z.infer<typeof GoesBackTo>;

export const AppPort = definePort({
  name: "A0.app",
  methods: {
    serverInfo: {
      args: EmptyArgs,
      result: AppServerInfo,
    },
    capabilities: {
      args: EmptyArgs,
      result: CapabilityMap,
    },
    health: {
      args: EmptyArgs,
      result: AppHealth,
    },
    reportClientError: {
      args: ClientErrorReport,
      result: z.null(),
    },
    reportClientTrace: {
      args: ClientTraceReport,
      result: z.null(),
    },
    /** A device's call and send times for the slow-load and lost-send alarm; an older server refuses it. */
    reportTimes: {
      args: TimesReport,
      result: z.null(),
    },
    /** A device's smoothness events (lag spikes, freezes, scrolls, typing, clicks, crashes); an older server refuses it. */
    reportEvents: {
      args: EventsReport,
      result: z.null(),
    },
    /** What the chats on this app's screen show, and which of them the server finds behind (`host.shown-check`). */
    reportShown: {
      args: ShownReport,
      result: ShownAnswer,
    },
    /** This app's person reads a chat that rests: it is read on their other devices too (`host.read-chats`). */
    reportRead: {
      args: ReadReport,
      result: z.null(),
    },
    /**
     * This link's app went behind others with its link still open (`resting`), or came back (`host.link-rest`): while it
     * rests, chats open in it are told about by push as if no page showed them, and its quiet link gets fewer beats.
     */
    restLink: {
      args: z.strictObject({ resting: z.boolean() }),
      result: z.null(),
    },
    reportClientLog: {
      args: ClientLogReport,
      result: ClientLogSaved,
    },
    debugReport: {
      args: EmptyArgs,
      result: DebugReport,
    },
    usableModels: {
      args: EmptyArgs,
      result: UsableModels,
    },
    ompUpdates: {
      args: EmptyArgs,
      result: OmpUpdates,
    },
    setOmpUpdates: {
      args: SetOmpUpdatesArgs,
      result: OmpUpdates,
    },
    /** Update now: asks the job beside the app to look for a new omp and test it now; it installs at the install hour. */
    requestOmpUpdate: {
      args: EmptyArgs,
      result: OmpUpdates,
    },
    appUpdates: {
      args: AppUpdatesArgs,
      result: AppUpdates,
    },
    /**
     * Installs a release of omp-app on the server's computer (a newer one, or the one before for Go back): downloads its
     * package, checks it against the release's checksums, installs it and restarts the server. Returns at once, the
     * download started; the server restarts when it is installed.
     */
    updateApp: {
      args: UpdateAppArgs,
      result: AppUpdates,
    },
    /** The update under way, for a progress bar; null when this server started none. */
    appUpdateProgress: {
      args: EmptyArgs,
      result: AppUpdateProgress.nullable(),
    },
    /** Null where Go back installs what ran here before the last update, or there is nothing to go back to. */
    goesBackTo: {
      args: EmptyArgs,
      result: GoesBackTo.nullable(),
    },
  },
  events: {},
});

export type AppPort = typeof AppPort;
export type AppClient = PortClient<AppPort>;
export type AppHandlers<Context> = PortHandlers<AppPort, Context>;
