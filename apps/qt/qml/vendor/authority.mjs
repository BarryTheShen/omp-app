// Made by apps/qt/tools/authority-qt.ts from apps/ui/src (quotes.ts, useYourYes.ts, vouched.ts): do not edit.
import { whenText } from "../threads.mjs";

const WHEN = { format: whenText };
const YOUR_YES_LINE_MAX = 200;
const YOUR_YES_LINES_MAX = 20;
if (!Array.prototype.flatMap)
  Object.defineProperty(Array.prototype, "flatMap", {
    value: function (make) { return [].concat(...this.map(make)); },
    writable: true,
    configurable: true,
  });

export const YOUR_YES = {
  "title": "What needs your yes",
  "about": "What chats and agents ask you about before they do it",
  "detail": "One a line, in your words. A yes covers the one matter you were asked about. Every chat is told this list as it starts; only you can change it, on your own devices.",
  "field": "What needs your yes, one a line",
  "lost": "Your list was changed by a program on the app's computer. The app's own list holds until you save yours again.",
  "save": "Save what needs your yes",
  "standard": "Use the app's list"
};
export const NOT_COUNTED = {
  "here": "What is written on it does not count as your word yet: it was let in by a command on the app's computer.",
  "elsewhere": "What is written on it does not count as your word yet. Say that it is yours on a device that counts."
};
export const WORDS_MARK_CHANGED = "What tells your own words from others' was replaced on the app's computer. If you did not set the app up anew there, a program did: quotes of you may be false.";

export function quoteHead({ chat, title, at, question, later }) {
  return [
    `${question === void 0 ? "You" : `You answered \u201C${question}\u201D`} in ${title === null ? chat === void 0 ? "a thread" : "a chat" : `\u201C${title}\u201D`}`,
    ...at === null ? [] : [WHEN.format(at)],
    ...later === void 0 ? [] : ["you answered anew since"]
  ].join(" \xB7 ");
}
export const quoteWords = ({ words }) => words ?? "What you wrote there is not kept any more.";
export function standsAt(entries, id) {
  const entry = entries.find((each) => each.id === id);
  return entry?.type === "answer" ? entry.ask : id;
}
export const linesFrom = (text) => text.split(`
`).flatMap((line) => line.trim() || []);
export function listProblem(lines) {
  if (lines.length > YOUR_YES_LINES_MAX)
    return `At most ${YOUR_YES_LINES_MAX} lines.`;
  const long = lines.find((line) => line.length > YOUR_YES_LINE_MAX);
  return long === void 0 ? null : `\u201C${long.slice(0, 30)}\u2026\u201D is longer than ${YOUR_YES_LINE_MAX} letters.`;
}
