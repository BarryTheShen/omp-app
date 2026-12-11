// Dashboard words and pure list calculations, kept in step with apps/ui/src/dashboard/{waiting,words}.ts.
// Qt's engine has no `Intl`: numbers and times are written here as en-US writes them (usage.mjs does the same).
import { count, short, spendWords as usageSpend } from "./usage.mjs";

export const STATE_WORDS = {
  working: "Working",
  waiting: "Waits for you",
  paused: "Paused",
  idle: "Idle",
};

export const STATE_SUMMARY = {
  working: "working",
  waiting: "wait for you",
  paused: "paused",
  idle: "idle",
};

export function requestWords(count_) {
  return count_ === 1 ? "1 request" : `${count(count_)} requests`;
}

export function dollars(cost) {
  return usageSpend(cost);
}

/** A chart axis's dollars as the web's axis writes them (Intl, at most two decimals): "$0", "$0.01", "$1.5", "$1,234". */
export function axisDollars(cost) {
  const cents = Math.round(cost * 100);
  const rest = cents % 100;
  const fraction = rest === 0 ? "" : rest % 10 === 0 ? `.${rest / 10}` : `.${String(rest).padStart(2, "0")}`;
  return `$${count(Math.trunc(cents / 100))}${fraction}`;
}

export function compact(value) {
  return short(value);
}

export function percent(value) {
  return `${Math.round(value * 1000) / 10}%`;
}

export function openQuestionsIn(list) {
  let count = 0;
  for (const chat of list.chats || [])
    for (const request of chat.requests || [])
      if (
        request.method === "ui.ask" ||
        request.method === "ui.form" ||
        request.method === "ui.confirm" ||
        request.method === "ui.select"
      )
        count += 1;
  return count;
}

export function dueIn(board, on) {
  if (on === undefined) {
    const now = new Date();
    on = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  let count = 0;
  for (const item of board.items || [])
    if (item.state !== "done" && item.state !== "dropped" && item.due !== null && item.due <= on)
      count += 1;
  return count;
}

export function dashboardLabel(waiting) {
  return waiting > 0 ? `Dashboard, ${waiting} waiting for you` : "Dashboard";
}

export function taskWords(task) {
  return task.text;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Midnight here, on `today`'s day. */
function startOf(today) {
  return new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

/** A due day as the web's list says it (`todos.ts` dayWords): today, tomorrow, yesterday, else "Sat, Dec 12". */
export function dayWords(day, today = new Date()) {
  const [year, month, date] = day.split("-").map(Number);
  const at = new Date(year, month - 1, date);
  const days = Math.round((at.getTime() - startOf(today).getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return `${WEEKDAYS[at.getDay()]}, ${MONTHS[at.getMonth()]} ${at.getDate()}`;
}

/** Whether a to-do not done yet was due before today (its due words turn the bad colour, as the web's). */
export function todoOverdue(item, today = new Date()) {
  if (item.due === null || item.state === "done" || item.state === "dropped") return false;
  const [year, month, date] = item.due.split("-").map(Number);
  return new Date(year, month - 1, date).getTime() < startOf(today).getTime();
}

/** The small words under a to-do's title, as the web's row: Doing, Dropped, its due day, Notes. */
export function todoNote(item, today = new Date()) {
  const words = [];
  if (item.state === "doing") words.push("Doing");
  if (item.state === "dropped") words.push("Dropped");
  if (item.due !== null) words.push(`Due ${dayWords(item.due, today)}`);
  if (item.notes !== "") words.push("Notes");
  return words.join(" · ");
}

export function listMarkdown(items, lists) {
  const blocks = [];
  for (const list of lists) {
    const inList = items.filter((item) => item.list === list);
    if (inList.length === 0) continue;
    const lines = inList.map((item) => {
      const notes = [];
      if (item.state === "doing") notes.push("doing");
      if (item.state === "dropped") notes.push("dropped");
      if (item.due !== null && item.state !== "done") notes.push(`due ${item.due}`);
      const mark = item.state === "done" ? "x" : " ";
      return `- [${mark}] ${item.title}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
    });
    blocks.push(`## ${list}\n\n${lines.join("\n")}`);
  }
  return `${blocks.join("\n\n")}\n`;
}

const two = (n) => String(n).padStart(2, "0");
/** A task's time as the web's `Intl.DateTimeFormat({weekday: "short", hour, minute})` writes it: "Fri 09:30". */
const taskClock = {
  format(at) {
    const day = new Date(at);
    return `${WEEKDAYS[day.getDay()]} ${two(day.getHours())}:${two(day.getMinutes())}`;
  },
};

export function whenWords(task) {
  if (task.when.kind === "free") return "As soon as its chat is free";
  if (task.when.kind === "reset")
    return task.after === null
      ? "After its window resets"
      : `After its window resets, at ${taskClock.format(task.after)}`;
  return `At ${taskClock.format(task.when.at)}`;
}

export function targetWords(task, running) {
  if (task.target.kind === "new") {
    const parts = task.target.folder.split("/").filter((part) => part !== "");
    return `A new chat in ${parts[parts.length - 1] || task.target.folder}`;
  }
  const chat = running.find((each) => each.threadId === task.target.threadId);
  return task.label ?? chat?.title ?? `A chat (${task.target.threadId.slice(0, 8)})`;
}
export function taskChoices(running) {
  const choices = running.map((chat) => ({
    value: `chat:${chat.threadId}`,
    label: chat.title || "New chat",
    target: { kind: "chat", threadId: chat.threadId },
    name: chat.title || "New chat",
  }));
  const folders = [];
  for (const chat of running) {
    if (!folders.includes(chat.folder)) folders.push(chat.folder);
  }
  for (const folder of folders) {
    const parts = folder.split("/").filter((part) => part !== "");
    const name = parts.length > 0 ? parts[parts.length - 1] : folder;
    choices.push({
      value: `new:${folder}`,
      label: `A new chat in ${name}`,
      target: { kind: "new", folder },
      name,
    });
  }
  return choices;
}

export function showsTodo(show, state) {
  return show === "all" || (show === "done" ? state === "done" : state === "open" || state === "doing");
}

/** Who made a to-do change, as the web's list says it (`todos.ts` authorWords). */
export function todoAuthor(author) {
  if (author.kind === "person") return "You";
  if (author.kind === "siyuan") return "A tick in SiYuan";
  return author.title ?? "A chat";
}

/** What a to-do change did, in the web's words (`todos.ts` changeWords): "marked done", "added", "moved to School". */
export function todoChangeWords(change) {
  const { before, after } = change;
  switch (change.action) {
    case "add":
      return "added";
    case "remove":
      return "removed";
    case "undo":
      return "took back a change to";
    case "move":
      return `moved to ${after?.list ?? "another list"}`;
    case "update":
      if (before !== null && after !== null && before.state !== after.state) {
        return after.state === "done"
          ? "marked done"
          : after.state === "doing"
            ? "started"
            : after.state === "dropped"
              ? "dropped"
              : "opened again";
      }
      if (before !== null && after !== null && before.title !== after.title) return "renamed";
      return "changed";
  }
  return "changed";
}

/** One change's line: "You removed “Milk”". */
export function todoChangeLine(change) {
  return `${todoAuthor(change.author)} ${todoChangeWords(change)} “${change.title}”`;
}

export function reorderBefore(items, id, beforeId) {
  const ordered = items.slice();
  const from = ordered.findIndex((item) => item.id === id);
  if (from < 0) return ordered;
  const [item] = ordered.splice(from, 1);
  const to = beforeId === null ? ordered.length : ordered.findIndex((each) => each.id === beforeId);
  ordered.splice(to < 0 ? ordered.length : to, 0, item);
  return ordered;
}

export function durationWords(ms) {
  if (ms === null) return "none";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

export function percentOf(text) {
  const value = Number(text.trim());
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null;
}

/** A clock time as the rules keep it, `HH:MM` from 00:00 to 23:59. */
export function isClock(text) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
}

/** A chat's name in a rule's list, as the web's (`usageControl.ts` chatName). */
export function chatName(id, running) {
  const chat = running.find((each) => each.threadId === id);
  if (chat !== undefined && chat.title !== null) return chat.title;
  return chat === undefined ? `A chat not running (${id.slice(0, 8)})` : "New chat";
}

export function usageScopeWords(rule, scope) {
  const on = scope.provider === null ? "" : ` on ${scope.provider}`;
  if (scope.everyChat) return `Every chat${on}`;
  return `${rule.chats.length === 1 ? "1 chat" : `${rule.chats.length} chats`}${on}`;
}

export function usageConditionWords(rule) {
  const conditions = [];
  if (rule.fiveHourAt !== null) conditions.push(`5-hour window at ${rule.fiveHourAt}%`);
  if (rule.weeklyAt !== null) conditions.push(`weekly window at ${rule.weeklyAt}%`);
  if (rule.paceAt !== null) conditions.push(`pace past ${rule.paceAt}% at the reset`);
  if (rule.hours !== null) conditions.push(`${rule.hours.from} to ${rule.hours.to}`);
  if (rule.accounts === "together" && (rule.fiveHourAt !== null || rule.weeklyAt !== null))
    conditions.push("accounts together");
  return conditions.join(" · ");
}

export function usageActivityWords(entry) {
  const words = {
    paused: "Paused",
    continued: "Continued in its turn",
    held_again: "Held again before its turn",
    resumed_by_hand: "Resumed by hand",
    continued_now: "Continued now, out of its turn",
    skipped: "Skipped, left paused for you",
  };
  return words[entry.action] || entry.action;
}

export function usagePaceWords(window) {
  if (window.perHour === null) return "not enough readings in the last hour for a pace yet";
  const fullAt = window.fullAt === null ? null : Date.parse(window.fullAt);
  return `${Number(window.perHour).toFixed(1)}% an hour${
    fullAt !== null && Number.isFinite(fullAt)
      ? `: full at ${taskClock.format(fullAt)}`
      : window.atReset !== null
        ? `: about ${Math.round(window.atReset)}% at its reset`
        : ""
  }`;
}
export function usageWhenWords(at, now) {
  const date = new Date(at);
  const hours = date.getHours();
  const clock = `${two(hours % 12 || 12)}:${two(date.getMinutes())}${hours < 12 ? " AM" : " PM"}`;
  if (Math.abs(at - now) < 24 * 3600000) return clock;
  return `${WEEKDAYS[date.getDay()]} ${clock}`;
}

export function usageCacheWords(since, now) {
  if (now - since >= 5 * 60000)
    return `Paused at ${usageWhenWords(since, now)}: its prompt cache has likely expired, so continuing writes it again once.`;
  const minutes = Math.floor((now - since) / 60000);
  return minutes < 1
    ? "Paused just now: its prompt cache is likely still warm."
    : `Paused ${minutes} min ago: its prompt cache is likely still warm.`;
}

export function usageHoldWords(hold, rules, now) {
  const rule = rules.find((each) => each.id === hold.rule);
  const until = hold.until === null ? "" : ` until ${usageWhenWords(hold.until, now)}`;
  const by = hold.rule === "@budget" ? "Its own budget" : rule === undefined ? "Its own limit" : rule.name;
  switch (hold.reason || "five_hour") {
    case "five_hour": return `${by}: the 5-hour window is at its limit${until}`;
    case "weekly": return `${by}: the weekly window is at its limit${until}`;
    case "pace": return `${by}: the 5-hour window would pass its line before the reset${until}`;
    case "hours": return `${by}: inside its hours${until}`;
    default: return `${by}: the 5-hour window is at its limit${until}`;
  }
}

export function usageReasonWords(reason) {
  const words = {
    five_hour: "the 5-hour window at its limit",
    weekly: "the weekly window at its limit",
    pace: "the 5-hour window heading past its line",
    hours: "inside its hours",
  };
  return reason === null ? "" : words[reason] || "";
}

export function taskStatusWords(task, running) {
  if (task.state === "failed") return `Not sent: ${task.problem ?? "the chat could not take it"}`;
  const sentAt = task.sentAt === null ? "" : ` · ${taskClock.format(task.sentAt)}`;
  return `Sent to ${targetWords(task, running)}${sentAt}`;
}

export function runningSummary(running) {
  const counts = { working: 0, waiting: 0, paused: 0, idle: 0 };
  for (const chat of running) counts[chat.state] += 1;
  return `${counts.working} ${STATE_SUMMARY.working} · ${counts.waiting} ${STATE_SUMMARY.waiting} · ${counts.paused} ${STATE_SUMMARY.paused} · ${counts.idle} ${STATE_SUMMARY.idle}`;
}

export function partWords(share) {
  if (!Number.isFinite(share) || share <= 0) return "0%";
  if (share < 0.1) return "under 0.1%";
  if (share < 9.95) return `${(Math.round(share * 10) / 10).toString()}%`;
  return `${Math.round(share)}%`;
}

export function spendWords(cost) {
  return usageSpend(cost);
}
