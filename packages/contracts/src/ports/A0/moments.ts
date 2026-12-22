import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { MomentStep } from "./app";

/**
 * Whose a slow moment was: the network's, the server's (it worked that long), the app's design (its own data in the way,
 * or too many trips), the app's (it was busy itself), or not known.
 */
export const MomentBlame = z.enum(["network", "server", "design", "app", "unexplained"]);
export type MomentBlame = z.infer<typeof MomentBlame>;

const Count = z.int().nonnegative();
const Ms = z.number().finite().nonnegative();
/** How many were whose. */
export const MomentBlames = z.strictObject({
  network: Count,
  server: Count,
  design: Count,
  app: Count,
  unexplained: Count,
});
export type MomentBlames = z.infer<typeof MomentBlames>;

/**
 * How long the app was used, and how many slow moments came in it: things its person could notice, those within ten
 * seconds of each other counted as one, whose its longest was.
 */
const Used = { useMs: Ms, moments: Count, blames: MomentBlames };

/** A part of the days looked at: one day (`2026-12-22`), or one version (`app`, as the app names it). */
export const MomentsPart = z.union([
  z.strictObject({ day: z.string().max(20) }),
  z.strictObject({ app: z.string().max(80) }),
]);
export type MomentsPart = z.infer<typeof MomentsPart>;

export const MomentsSummaryArgs = z.strictObject({
  /** The kind of device, one of the answer's `devices`; without it the one used most. */
  device: z.string().max(40).optional(),
  days: z.int().min(1).max(60),
  /** Whose days: a time zone's name (`Asia/Shanghai`); the server's without it. */
  timeZone: z.string().max(60).optional(),
  /** What `kinds` tells of; the last day the app was used without it. */
  of: MomentsPart.optional(),
});
export type MomentsSummaryArgs = z.infer<typeof MomentsSummaryArgs>;

/** How smoothly an app ran for its person, from what it told of itself (`A0.app.reportEvents`). */
export const MomentsSummary = z.strictObject({
  /** The kinds of device used in these days, the most used first. */
  devices: z.array(z.strictObject({ device: z.string(), useMs: Ms })),
  /** The one this is about; null when none was used. */
  device: z.string().nullable(),
  /** The days it was used on (`2026-12-22`), oldest first. */
  days: z.array(z.strictObject({ day: z.string(), ...Used })),
  /**
   * The versions it ran, oldest first: `app` as the app names its own, `server` the server's when it was first used,
   * `from` when that was (ms since 1970).
   */
  versions: z.array(
    z.strictObject({ app: z.string(), server: z.string().nullable(), from: Ms, ...Used }),
  ),
  /** What `kinds` is about. */
  of: MomentsPart.nullable(),
  /** What it was, the most frequent first: each one counted, how long (or how far) it usually was, and its worst. */
  kinds: z.array(
    z.strictObject({
      name: z.string(),
      count: Count,
      unit: z.enum(["ms", "pt"]),
      typical: Ms,
      worst: Ms,
      blames: MomentBlames,
    }),
  ),
});
export type MomentsSummary = z.infer<typeof MomentsSummary>;

export const MomentsRecentArgs = z.strictObject({
  device: z.string().max(40),
  /** Only this kind (`MomentsSummary.kinds`). */
  name: z.string().max(160).optional(),
  /** Only this day's, or this version's. */
  of: MomentsPart.optional(),
  timeZone: z.string().max(60).optional(),
  limit: z.int().min(1).max(50),
});
export type MomentsRecentArgs = z.infer<typeof MomentsRecentArgs>;

/** One slow moment as it was told, with what the app did around it. */
export const MomentTold = z.strictObject({
  /** When it began, in ms since 1970. */
  at: Ms,
  app: z.string(),
  name: z.string(),
  unit: z.enum(["ms", "pt"]),
  amount: Ms,
  screen: z.string().optional(),
  chat: z.string().optional(),
  blame: MomentBlame,
  why: z.string(),
  /** How the device reached the server then (`direct`, `relay tok`). */
  path: z.string().optional(),
  steps: z.array(MomentStep),
});
export type MomentTold = z.infer<typeof MomentTold>;

/** The slow moments of the person's apps (`host.moments-log`): how many in a minute of use, whose, and what happened. */
export const MomentsPort = definePort({
  name: "A0.moments",
  methods: {
    summary: { args: MomentsSummaryArgs, result: MomentsSummary },
    /** The newest ones, newest first. */
    recent: {
      args: MomentsRecentArgs,
      result: z.strictObject({ moments: z.array(MomentTold) }),
    },
  },
  events: {},
});
export type MomentsPort = typeof MomentsPort;
export type MomentsClient = PortClient<MomentsPort>;
export type MomentsHandlers<Context> = PortHandlers<MomentsPort, Context>;
