// One message to all agents and chats (`A0.broadcasts`): what its dialog says, and what each press makes of what is typed in it.
// The web's `standing/toAll.ts` and `useToAll.ts`, which `tools/toall.test.ts` holds this to.
import { momentText } from "./threads.mjs";

/** The letters one takes. */
export const TEXT_MAX = 4000;
/** For how many hours it may count; null: until it is taken back. */
export const HOURS = [1, 24, 48, 168, null];
const HOURS_FIRST = 48;

export const TO_ALL = {
  title: "Message to all",
  about: "It wakes nobody: who is at work reads it at the next step, the others with their next turn.",
  field: "What they should know",
  to: "Goes to",
  counts: "Counts for",
  forGood: "Each new job of an agent reads it, until you take it back.",
  send: "Send",
  sent: "Sent",
  takeBack: "Take back",
  /** The right an agent's page gives it. */
  may: "Send a message to all agents and chats",
  mayHint: "In its own name, at most 3 a day. You see each one and can take it back",
};

/** How long one counts, as it is chosen. */
export function hoursWords(hours) {
  if (hours === null) return "No limit";
  const said = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (hours % 168 === 0) return said(hours / 168, "week");
  return hours % 24 === 0 ? said(hours / 24, "day") : said(hours, "hour");
}

/** A message's own id: sent again as it is after the line broke, it is one. */
const newCall = () => `qt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** What is typed and chosen in the form: `{text, to: {agents, chats}, hours, call}`. */
export const newToAll = () => ({
  text: "",
  to: { agents: true, chats: true },
  hours: HOURS_FIRST,
  call: newCall(),
});

/** The form with a change made in it: another message from then on. */
export const changedToAll = (typed, change) => Object.assign({}, typed, change, { call: newCall() });

/** The form once the server refused what was sent from it: those words again, before what was typed since. */
export const backInForm = (refused, typed) =>
  typed.text.trim() === ""
    ? refused
    : changedToAll(refused, { text: `${refused.text}\n\n${typed.text}` });

/** What it lacks to be sent; null: nothing. */
export function toAllLacks({ text, to }) {
  const length = text.trim().length;
  if (length === 0) return "Write what they should know.";
  if (length > TEXT_MAX) return "At most 4,000 letters.";
  return to.agents || to.chats ? null : "Say whom it goes to.";
}

/** One as it stands in the list from the press on; the server's own answers for it later, under the same `call`. */
export function onItsWayToAll({ text, to, hours, call }, at) {
  return {
    id: call,
    call,
    by: { kind: "person" },
    text: text.trim(),
    quotes: [],
    to,
    at,
    until: hours === null ? null : at + hours * 3600000,
    takenBackAt: null,
    agents: [],
    chats: 0,
  };
}

const byTime = (all) => all.slice().sort((a, b) => b.at - a.at);

/** The list once the server said how one of them stands now. */
export const withOne = (read, one) =>
  byTime([one].concat((read ?? []).filter(({ id }) => id !== one.id)));

/**
 * What the list shows, the newest first: what the server has (`read`; null until it was read once), those on their way that
 * it does not have yet (`onItsWay`), and each one whose Take back was pressed (`taking`: when, by its id) as taken back.
 */
export function listed(read, sending, taking) {
  if (read === null && sending.length === 0) return null;
  const there = new Set((read ?? []).map(({ call }) => call));
  const waiting = sending
    .filter(({ call }) => !there.has(call))
    .map((one) => Object.assign({}, one, { onItsWay: true }));
  return byTime(
    waiting.concat(read ?? []).map((one) => {
      const at = taking[one.id];
      return at === undefined || one.takenBackAt !== null ? one : Object.assign({}, one, { takenBackAt: at });
    }),
  );
}

/** Whether nobody gets it any more (the contracts' `isBroadcastOver`). */
export const isOver = ({ until, takenBackAt }, now) => takenBackAt !== null || (until !== null && until <= now);

const whom = ({ agents, chats }) =>
  agents && chats ? "all agents and chats" : agents ? "all agents" : "all chats";

/** The line over one that was sent: whose it is, to whom and when. */
export const sentLine = ({ by, to, at }, now) =>
  `${by.kind === "person" ? "You" : by.name} to ${whom(to)} · ${momentText(at, now)}`;

/** Until when it counts, or since when it does not. */
export function countsLine(sent, now) {
  if (sent.takenBackAt !== null) return `Taken back ${momentText(sent.takenBackAt, now)}`;
  if (sent.until === null) return "Counts until you take it back";
  return isOver(sent, now) ? `Over since ${momentText(sent.until, now)}` : `Counts until ${momentText(sent.until, now)}`;
}

/** The agents that are named before the others are counted. */
const NAMED = 3;

/** Who has read it so far. */
export function readBy({ agents, chats }, nameOf) {
  const more = agents.length - NAMED;
  const parts = agents
    .slice(0, more === 1 ? NAMED + 1 : NAMED)
    .map(nameOf)
    .concat(
      more > 1 ? [`${more} more agents`] : [],
      chats === 0 ? [] : [chats === 1 ? "1 chat" : `${chats} chats`],
    );
  const last = parts.pop();
  if (last === undefined) return "Nobody has read it yet";
  return `Read by ${parts.length === 0 ? last : `${parts.join(", ")} and ${last}`}`;
}
