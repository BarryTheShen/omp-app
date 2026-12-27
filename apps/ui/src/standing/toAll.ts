/** What the dialog for a message to all says (`A0.broadcasts`), on the web and in the iPhone app: no DOM. */
import {
  AGENT_BROADCASTS_A_DAY,
  type AgentId,
  BROADCAST_HOURS_FIRST,
  BROADCAST_TEXT_MAX,
  type Broadcast,
  type BroadcastTo,
  isBroadcastOver,
} from "@omp-app/contracts";
import { newSendId } from "../chat/sendOnce";
import { moment } from "../panels/workbench/etas";

export const TO_ALL = {
  title: "Message to all",
  about:
    "It wakes nobody: who is at work reads it at the next step, the others with their next turn.",
  field: "What they should know",
  to: "Goes to",
  counts: "Counts for",
  forGood: "Each new job of an agent reads it, until you take it back.",
  send: "Send",
  sent: "Sent",
  takeBack: "Take back",
  /** The right an agent's page gives it. */
  may: "Send a message to all agents and chats",
  mayHint: `In its own name, at most ${AGENT_BROADCASTS_A_DAY} a day. You see each one and can take it back`,
} as const;

/** How long one counts, as it is chosen. */
export function hoursWords(hours: number | null): string {
  if (hours === null) return "No limit";
  const said = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (hours % (7 * 24) === 0) return said(hours / (7 * 24), "week");
  return hours % 24 === 0 ? said(hours / 24, "day") : said(hours, "hour");
}

/** What is typed and chosen in its form. */
export interface ToAllTyped {
  readonly text: string;
  readonly to: BroadcastTo;
  readonly hours: number | null;
  /** This message's own id: sent again as it is after the line broke, it is one. */
  readonly call: string;
}

export const newToAll = (): ToAllTyped => ({
  text: "",
  to: { agents: true, chats: true },
  hours: BROADCAST_HOURS_FIRST,
  call: newSendId(),
});

/** The form with a change made in it: another message from then on. */
export const changedToAll = (
  typed: ToAllTyped,
  change: Partial<Omit<ToAllTyped, "call">>,
): ToAllTyped => ({ ...typed, ...change, call: newSendId() });

/** The form once the server refused what was sent from it: those words again, before what was typed since. */
export const backInForm = (refused: ToAllTyped, typed: ToAllTyped): ToAllTyped =>
  typed.text.trim() === ""
    ? refused
    : changedToAll(refused, { text: `${refused.text}\n\n${typed.text}` });

/** What it lacks to be sent; null: nothing. */
export function toAllLacks({ text, to }: ToAllTyped): string | null {
  const length = text.trim().length;
  if (length === 0) return "Write what they should know.";
  if (length > BROADCAST_TEXT_MAX)
    return `At most ${BROADCAST_TEXT_MAX.toLocaleString("en-US")} letters.`;
  return to.agents || to.chats ? null : "Say whom it goes to.";
}

/** One as it stands in the list from the press on; the server's own answers for it later, under the same `call`. */
export function onItsWayToAll({ text, to, hours, call }: ToAllTyped, at: number): Broadcast {
  return {
    id: call,
    call,
    by: { kind: "person" },
    text: text.trim(),
    quotes: [],
    to,
    at,
    until: hours === null ? null : at + hours * 3_600_000,
    takenBackAt: null,
    agents: [],
    chats: 0,
  };
}

/** Those on their way that the list does not have yet: it can have one before the answer to who sent it is here. */
export const stillOnItsWay = (
  sending: readonly Broadcast[],
  read: readonly Broadcast[],
): readonly Broadcast[] => {
  const there = new Set(read.map(({ call }) => call));
  return sending.filter(({ call }) => !there.has(call));
};

const whom = ({ agents, chats }: BroadcastTo): string =>
  agents && chats ? "all agents and chats" : agents ? "all agents" : "all chats";

/** The line over one that was sent: whose it is, to whom and when. */
export const sentLine = ({ by, to, at }: Broadcast, now: number): string =>
  `${by.kind === "person" ? "You" : by.name} to ${whom(to)} · ${moment(at, now)}`;

/** Until when it counts, or since when it does not. */
export function countsLine(sent: Broadcast, now: number): string {
  if (sent.takenBackAt !== null) return `Taken back ${moment(sent.takenBackAt, now)}`;
  if (sent.until === null) return "Counts until you take it back";
  return isBroadcastOver(sent, now)
    ? `Over since ${moment(sent.until, now)}`
    : `Counts until ${moment(sent.until, now)}`;
}

/** The agents that are named before the others are counted. */
const NAMED = 3;

/** Who has read it so far. */
export function readBy(
  { agents, chats }: Pick<Broadcast, "agents" | "chats">,
  nameOf: (agent: AgentId) => string,
): string {
  const more = agents.length - NAMED;
  const parts = [
    ...agents.slice(0, more === 1 ? NAMED + 1 : NAMED).map(nameOf),
    ...(more > 1 ? [`${more} more agents`] : []),
    ...(chats === 0 ? [] : [chats === 1 ? "1 chat" : `${chats} chats`]),
  ];
  const last = parts.pop();
  if (last === undefined) return "Nobody has read it yet";
  return `Read by ${parts.length === 0 ? last : `${parts.join(", ")} and ${last}`}`;
}
