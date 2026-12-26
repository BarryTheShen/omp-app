import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { FolderPath } from "../../core/ids";
import { WorkThreadId } from "./work-threads";

/**
 * Watches: programs on the server's computer that look after something for hours or days (`omp-app watch add`). The app
 * keeps one list of them, starts what should run and does not, also after the computer was restarted, and says in a watch's
 * thread how it ended. What the apps read is `z.object`: a later version's field is left out by an app from before.
 */

/** Its name in commands and in the list. */
export const WatchName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "small letters, digits and - only, at most 40 of them");
export type WatchName = z.infer<typeof WatchName>;

export const WATCH_ABOUT_MAX = 200;
/** The shortest time between two runs of a watch that runs again and again. */
export const WATCH_EVERY_MIN = 10_000;
/** How many runs in a row that end with an error are told of, once. */
export const WATCH_BAD_TOLD = 5;

export const Watch = z.object({
  name: WatchName,
  /** What it is for, in the words of whoever added it. */
  about: z.string(),
  /** Its command, as one line. */
  command: z.string(),
  /** The Workbench thread that hears how it ended. */
  thread: WorkThreadId.nullable(),
  /** When it is stopped at the latest. */
  until: z.number().nullable(),
  /** Runs again and again, this long after each run (ms), until one ends well; with `keep` after that too. */
  every: z.number().nullable(),
  /** Started again however it ends. */
  keep: z.boolean(),
  running: z.boolean(),
  /** When its present run began, or its last; null before the first. */
  startedAt: z.number().nullable(),
  /** When it runs next; null while it runs and once it is over. */
  next: z.number().nullable(),
  /** How many runs in a row ended with an error. */
  bad: z.int().nonnegative(),
  /** How it ended for good: its program `well` or `badly`, or its `time` was up. */
  over: z.object({ at: z.number(), how: z.enum(["well", "badly", "time"]) }).nullable(),
});
export type Watch = z.infer<typeof Watch>;

/** The watches in the order they were added; one that is over stays among them for three days. */
export const WatchesResult = z.object({ watches: z.array(Watch) });
export type WatchesResult = z.infer<typeof WatchesResult>;

/** Where `omp-app watch` posts what it is asked, on the server's own computer. */
export const WATCH_COMMAND_PATH = "/watches/command";

/** What `omp-app watch` asks. `until` and `every` as they were written. */
export const WatchCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("add"),
    name: WatchName,
    about: z.string().trim().min(1).max(WATCH_ABOUT_MAX),
    argv: z.array(z.string()).min(1).max(1_000),
    folder: FolderPath,
    /** Where its programs are looked for: the `PATH` of the shell that added it. */
    path: z.string().max(20_000),
    thread: WorkThreadId.optional(),
    until: z.string().max(60).optional(),
    every: z.string().max(20).optional(),
    keep: z.boolean(),
    /** Takes the place of the watch that has this name. */
    replace: z.boolean(),
  }),
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({ action: z.literal("stop"), name: WatchName }),
]);
export type WatchCommand = z.infer<typeof WatchCommand>;

export const WatchesPort = definePort({
  name: "A0.watches",
  methods: {
    list: { args: z.strictObject({}), result: WatchesResult },
    /** Stops a watch and takes it off the list; its thread hears of it. */
    stop: { args: z.strictObject({ name: WatchName }), result: z.null() },
  },
  events: {
    changed: { payload: z.object({ at: z.number() }) },
  },
});
export type WatchesPort = typeof WatchesPort;
export type WatchesClient = PortClient<WatchesPort>;
export type WatchesHandlers<Context> = PortHandlers<WatchesPort, Context>;
