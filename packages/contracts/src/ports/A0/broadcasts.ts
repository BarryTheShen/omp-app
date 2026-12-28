import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { ThreadId } from "../../core/ids";
import { AgentId } from "./agents";
import { WorkThreadQuote } from "./work-threads";

/**
 * One message to all agents, all chats or both. It wakes nobody: a chat at work reads it at its next step, any other with
 * its next turn, and each job an agent begins while it counts has it in its first words.
 */
export const BROADCAST_TEXT_MAX = 4_000;
/** How long one counts, as the apps offer it, in hours; null: until it is taken back. */
export const BROADCAST_HOURS: readonly (number | null)[] = [1, 24, 48, 7 * 24, null];
export const BROADCAST_HOURS_FIRST = 48;
export const BROADCAST_HOURS_MAX = 366 * 24;
/** What an agent the person allows it may send: in any 24 hours, and how long one of its counts. */
export const AGENT_BROADCASTS_A_DAY = 3;
export const AGENT_BROADCAST_HOURS_MAX = 7 * 24;

export const BroadcastId = z.string().min(1).max(64);
export type BroadcastId = z.infer<typeof BroadcastId>;

export const BroadcastTo = z
  .object({ agents: z.boolean(), chats: z.boolean() })
  .refine(({ agents, chats }) => agents || chats, "It goes to the agents, the chats or both.");
export type BroadcastTo = z.infer<typeof BroadcastTo>;

/**
 * Who sent it: the person, or one they allow it, by the name it had then: a persistent agent, which is a chat
 * (`PersistentChat.toAll`), or one that works job by job (`Agent.sends`).
 */
export const BroadcastBy = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person") }),
  z.object({ kind: z.literal("chat"), chat: ThreadId, name: z.string() }),
  z.object({ kind: z.literal("agent"), agent: AgentId, name: z.string() }),
]);
export type BroadcastBy = z.infer<typeof BroadcastBy>;

export const Broadcast = z.object({
  id: BroadcastId,
  /** What it was sent under (`send`): who sent it knows it in the list by this, also before the answer came. */
  call: z.string(),
  by: BroadcastBy,
  text: z.string(),
  /** The person's own words under an agent's, which the app looked up. */
  quotes: z.array(WorkThreadQuote),
  to: BroadcastTo,
  at: z.int().nonnegative(),
  /** Until when it counts: past it nobody gets it any more. Null: until it is taken back. */
  until: z.int().nonnegative().nullable(),
  takenBackAt: z.int().nonnegative().nullable(),
  /** Who has it so far: which agents, and how many chats. */
  agents: z.array(AgentId),
  chats: z.int().nonnegative(),
});
export type Broadcast = z.infer<typeof Broadcast>;

/** Whether nobody gets it any more. */
export const isBroadcastOver = (
  { until, takenBackAt }: Pick<Broadcast, "until" | "takenBackAt">,
  now: number,
): boolean => takenBackAt !== null || (until !== null && until <= now);

export const BroadcastsResult = z.object({ broadcasts: z.array(Broadcast) });
export type BroadcastsResult = z.infer<typeof BroadcastsResult>;

const capability = "host.broadcasts";

export const BroadcastsPort = definePort({
  name: "A0.broadcasts",
  methods: {
    /** The last ones sent, the newest first. */
    list: { args: z.strictObject({}), result: BroadcastsResult, capability },
    /** Sends one, in the person's words. `call`: taken once, however often it is sent. */
    send: {
      args: z.strictObject({
        text: z.string().trim().min(1).max(BROADCAST_TEXT_MAX),
        to: BroadcastTo,
        hours: z.int().min(1).max(BROADCAST_HOURS_MAX).nullable(),
        /** The person's time zone: its times are written in it. */
        zone: z.string().min(1).max(64),
        call: z.string().min(1).max(64),
      }),
      result: Broadcast,
      capability,
    },
    /** Nobody who has not got it gets it any more; who read it keeps it. */
    takeBack: { args: z.strictObject({ id: BroadcastId }), result: Broadcast, capability },
  },
  events: {
    /** One was sent or taken back, or somebody got one: `list` has them. */
    changed: { payload: z.object({ at: z.number() }), capability },
  },
});
export type BroadcastsPort = typeof BroadcastsPort;
export type BroadcastsClient = PortClient<BroadcastsPort>;
export type BroadcastsHandlers<Context> = PortHandlers<BroadcastsPort, Context>;
