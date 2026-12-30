/**
 * A chat's own wake-ups: the `wake_up` tool, which every chat of the person's has, and whose call the chat's host passes
 * on (`app.wake_up`).
 */
import { z } from "zod";
import { WAKE_UP_TEXT_MAX, WakeUpId, WakeUpTime } from "../ports/A0/wake-ups";

export const WAKE_UP_TOOL = "wake_up";

/** The days as the tool names them, by their number (0: Sunday). */
export const WAKE_UP_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** What the agent asked, as the host passes it on; the server says what is missing. */
export const WakeUpRequest = z.strictObject({
  op: z.enum(["list", "set", "remove"]),
  /** The one to change or to remove; none: a new one. */
  id: WakeUpId.optional(),
  /** None: every day. */
  days: z.array(z.enum(WAKE_UP_DAYS)).min(1).max(7).optional(),
  at: WakeUpTime.shape.at.optional(),
  zone: WakeUpTime.shape.zone.optional(),
  text: z.string().trim().min(1).max(WAKE_UP_TEXT_MAX).optional(),
  on: z.boolean().optional(),
});
export type WakeUpRequest = z.infer<typeof WakeUpRequest>;
