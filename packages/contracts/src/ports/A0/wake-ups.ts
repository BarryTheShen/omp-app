import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { ThreadId } from "../../core/ids";

/**
 * Wake-ups: times at which one of the person's chats is told something, on some days or every day. The person sets them in
 * the app, and a chat its own with its `wake_up` tool. The text comes into that chat as a notice of the app's: it starts a
 * turn in a chat at rest, one at work reads it at its next step, and one that is paused or held gets it once it is free.
 * What the apps read is `z.object`: a later version's field is left out by an app from before.
 */

/** How many one chat may have. */
export const WAKE_UPS_MAX = 20;
export const WAKE_UP_TEXT_MAX = 4_000;

/** Made by whoever sets it, so that setting it again after a lost line sets the same one. */
export const WakeUpId = z.string().regex(/^[a-z0-9]{4,40}$/);
export type WakeUpId = z.infer<typeof WakeUpId>;

/** When it rings: on these days (0: Sunday) as a clock in this zone shows this time. */
export const WakeUpTime = z.strictObject({
  days: z.array(z.int().min(0).max(6)).min(1).max(7),
  /** "09:00". */
  at: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter the time in 24-hour format, for example "09:00"'),
  /** As the time zone database names it: "Asia/Shanghai". */
  zone: z.string().min(1).max(64),
});
export type WakeUpTime = z.infer<typeof WakeUpTime>;

export const WakeUp = z.object({
  id: WakeUpId,
  chat: ThreadId,
  /** The chat's name; null while it has none. */
  title: z.string().nullable(),
  ...WakeUpTime.shape,
  text: z.string(),
  on: z.boolean(),
  /** Who wrote its text. */
  by: z.enum(["user", "chat"]),
  /** When it rings next; null while it is off. */
  next: z.number().nullable(),
  /** When it rang last; null before the first time. */
  last: z.number().nullable(),
  /** It rang, and the chat has not been told yet: it is paused, held by a usage rule, or cannot be opened just now. */
  waits: z.boolean(),
  /** Why the app switched it off. */
  problem: z.string().nullable(),
});
export type WakeUp = z.infer<typeof WakeUp>;

/** Every chat's, in the order they were set. */
export const WakeUpsResult = z.object({ wakeUps: z.array(WakeUp) });
export type WakeUpsResult = z.infer<typeof WakeUpsResult>;

export const SetWakeUpArgs = z.strictObject({
  id: WakeUpId,
  chat: ThreadId,
  ...WakeUpTime.shape,
  text: z.string().trim().min(1).max(WAKE_UP_TEXT_MAX),
  on: z.boolean(),
});
export type SetWakeUpArgs = z.infer<typeof SetWakeUpArgs>;

const capability = "host.wake-ups";

export const WakeUpsPort = definePort({
  name: "A0.wakeUps",
  methods: {
    list: { args: z.strictObject({}), result: WakeUpsResult, capability },
    /** Sets a wake-up, or changes the one with this id. */
    set: { args: SetWakeUpArgs, result: z.null(), capability },
    /** Takes one away; it is no failure when it is gone already. */
    remove: { args: z.strictObject({ id: WakeUpId }), result: z.null(), capability },
  },
  events: {
    /** One was set, changed or taken away, or rang: `list` has them. */
    changed: { payload: z.object({ at: z.number() }), capability },
  },
});
export type WakeUpsPort = typeof WakeUpsPort;
export type WakeUpsClient = PortClient<WakeUpsPort>;
export type WakeUpsHandlers<Context> = PortHandlers<WakeUpsPort, Context>;
