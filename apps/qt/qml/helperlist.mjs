// A chat's helpers (omp's subagents) as the window shows them, over the web's own rules (`vendor/helpers.mjs`, made by
// `tools/helpers-qt.ts`): the rows under a chat in the list (the web's `sidebar/HelperRows.tsx`) and what the view of one
// says of it (its `agents/helperFacts.ts`).

import { fmtCost, fmtTokens } from "./details.mjs";
import {
  AgentBoxes,
  agentRuns,
  doingNow,
  HELPER_ROWS,
  helperName,
  helpersSaid,
  howLong,
  STATE_WORDS,
  workedFor,
} from "./vendor/helpers.mjs";

/** Where this computer keeps what they hold: `{keptHere(key), keepHere(key, text)}` (`Boxes.qml`); null until a box shows. */
let computer = null;
export function keepIn(here) {
  computer = here;
}
const keeper = {
  get: (key) => Promise.resolve(computer === null ? "" : computer.keptHere(key)),
  set: (key, text) => Promise.resolve(computer === null ? undefined : computer.keepHere(key, text)),
  del: (key) => keeper.set(key, ""),
};
/** Each helper's message box, by its chat and id, in whichever window; what it holds outlives the app. */
export const boxes = new AgentBoxes(() => keeper);

/** The chats that had helpers in the last day (the session's `helpers`), by id, each with what its row `said` of them. */
export function countsOf(listed) {
  const counts = {};
  for (const chat of listed)
    counts[chat.threadId] = Object.assign({ said: helpersSaid(chat.working, chat.recent) }, chat);
  return counts;
}

/** What one does now, or came to. */
export const doing = (agent) =>
  (agentRuns(agent) ? doingNow(agent) : undefined) ?? STATE_WORDS[agent.status];

/** The rows of a chat's helpers, `agents` as `helperRows` gives them. */
export function rowsOf(chat, agents, now) {
  return agents.map((agent) => {
    const name = helperName(agent.id, agents);
    const ran = workedFor(agent, now);
    const time = ran === null ? "" : howLong(ran);
    return {
      kind: "helper",
      key: chat + " " + agent.id,
      chat,
      id: agent.id,
      file: agent.sessionFile ?? "",
      name,
      doing: doing(agent),
      time,
      works: agentRuns(agent),
      failed: agent.status === "failed",
      label: [name, doing(agent)].concat(time === "" ? [] : [time]).join(", "),
    };
  });
}

/**
 * The list's items with the helpers of each unfolded chat under its row: those `told` (`{rows, total, coming}` by chat),
 * empty room for the ones still to come, and the row that leads to all of them. The chats under them stand where they will
 * from the press on.
 */
export function withHelpers(items, told) {
  const out = [];
  for (const item of items) {
    out.push(item);
    if (item.unfolded !== true) continue;
    const { rows, total, coming } = told[item.id] ?? {
      rows: [],
      total: null,
      coming: Math.min(HELPER_ROWS, item.recent),
    };
    out.push(...rows);
    for (let at = 0; at < coming; at += 1) out.push({ kind: "room", key: item.id + " " + at });
    out.push({
      kind: "all",
      key: item.id,
      id: item.id,
      file: item.sessionFile ?? "",
      text: total ? "All " + total : "All",
      label: (total ? "All " + total : "All") + " subagents of " + item.title,
    });
  }
  return out;
}

/** How long it has worked, or did (`ran`, null when that is not known), and what omp counted of it, each in words. */
export function numbersOf(agent, ran) {
  const counted = agent?.progress;
  const words = ran === null ? [] : [howLong(ran)];
  if (!counted) return words;
  return words.concat([
    `${counted.toolCount} ${counted.toolCount === 1 ? "tool" : "tools"}`,
    fmtTokens(counted.tokens) + " tokens",
    fmtCost(counted.cost),
  ]);
}

/** Words as they stand in styled text. */
export const escaped = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
