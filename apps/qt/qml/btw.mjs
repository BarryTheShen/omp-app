// The side questions' pieces and words as the web app's (`apps/ui/src/btw/btw.ts`, `panels/btw/BtwPanel.tsx`), held
// to them by `tools/btw.test.ts`. ES2016, as Qt's engine reads it.

/**
 * `/btw` typed in the message box, read as omp reads it: the question after the command (empty for `/btw` alone, which
 * opens the history), or null for any other text.
 */
export function btwQuestion(text) {
  const match = /^\/btw(?:\s([\s\S]*))?$/.exec(text.trim());
  return match === null ? null : (match[1] === undefined ? "" : match[1]).trim();
}

/** omp's `getBtwLatestTurn`: the turn a topic shows last. */
export function latestTurn(record) {
  const followUps = record.followUps;
  return followUps !== undefined && followUps.length > 0 ? followUps[followUps.length - 1] : record;
}

/** omp's `getBtwTurns`: the first turn, then the follow-ups. */
export function turnsOf(record) {
  return [record].concat(record.followUps === undefined ? [] : record.followUps);
}

/** omp's `getBtwCopyText`: the newest answer that is not blank, with its own whitespace; undefined when none is. */
export function copyText(record) {
  const turns = turnsOf(record);
  for (let index = turns.length - 1; index >= 0; index--) {
    const answer = turns[index].answer || "";
    if (answer.trim()) return answer;
  }
  return undefined;
}

/** Whether a topic's newest turn still answers. */
export function isRunning(record) {
  return latestTurn(record).status === "running";
}

/** A status worth naming next to an answer, in omp's words, with its tone; an answered question needs none. */
export function statusWords(status) {
  switch (status) {
    case "running":
      return { text: "Answering", tone: "accent" };
    case "cancelled":
      return { text: "Cancelled", tone: "warn" };
    case "error":
      return { text: "Failed", tone: "err" };
    case "interrupted":
      return { text: "Interrupted", tone: "warn" };
    default:
      return { text: "", tone: "" };
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n) => (n < 10 ? "0" : "") + n;

/** omp's time in its history (`#timeFormat`): 24-hour hours and minutes, as the web's `Intl` "en" with h23. */
export function timeWords(ms) {
  const at = new Date(ms);
  return two(at.getHours()) + ":" + two(at.getMinutes());
}

/** omp's date of a topic's first question (`#dateFormat`): "Dec 4, 2026, 09:05". */
export function dateWords(ms) {
  const at = new Date(ms);
  return MONTHS[at.getMonth()] + " " + at.getDate() + ", " + at.getFullYear() + ", " + timeWords(ms);
}

/** The line over a turn: the first question's date, else "Follow-up · time". */
export function turnLine(turn, index) {
  return index === 0 ? dateWords(turn.createdAt) : "Follow-up · " + timeWords(turn.createdAt);
}

/** A topic's follow-ups, as its row says them: "" when none. */
export function followUpWords(record) {
  const count = record.followUps === undefined ? 0 : record.followUps.length;
  return count === 0 ? "" : "· " + count + " follow-up" + (count === 1 ? "" : "s");
}

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A question as a row's label (Qt's styled text): its `code` in the monospace face, without the backticks. */
export function questionLabel(text) {
  return text
    .split(/`([^`]+)`/)
    .map((part, index) => (part === "" ? "" : index % 2 === 0 ? escape(part) : "<tt>" + escape(part) + "</tt>"))
    .join("");
}

/** The topic the panel shows: the picked one, else the newest; undefined without any. */
export function currentOf(records, selected) {
  if (records === null || records.length === 0) return undefined;
  for (let at = 0; at < records.length; at++) if (records[at].id === selected) return records[at];
  return records[0];
}
