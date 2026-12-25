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

/** A tick of a cost axis whose highest bar is `highest`, as the web's `axisCost`: "$0", cents ("$0.01", "$1.50",
 * "$1,234.00"), or as many places as that bar needs so the ticks do not all read "$0" ("$0.0004"), at most six. */
export function axisDollars(cost, highest = cost) {
  if (cost === 0) return "$0";
  const places = highest > 0 ? Math.min(6, Math.max(2, Math.ceil(-Math.log10(highest)) + 1)) : 2;
  const fixed = cost.toFixed(places);
  const [whole, fraction] = fixed.split(".");
  const shown = fraction.length > 2 ? fraction.replace(/0+$/, "").padEnd(2, "0") : fraction;
  return `$${count(Number(whole))}.${shown}`;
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

/** The headings of notices from known sources (`core/src/notices.rs`); others read "Notice from <source>". */
const NOTICE_HEADINGS = {
  questions: "Your answers from Questions",
  "issue-watch": "From the issue watcher",
  wake: "Scheduled wake-up",
  "agent-access": "Agent access",
  thread: "From Workbench",
  "chat-thread": "From another chat's agent",
  restart: "omp was started again",
};
const NOTICE = /^<app-notice source="([a-z][a-z0-9-]{0,31})">\n([^<]*\S[^<]*)\n<\/app-notice>$/;

/**
 * A task's message as its row says it: `{heading, text, source}`, a notice's heading over its own words (the web's
 * `taskWords`); of the person's own words only `text`.
 */
export function taskWords(task) {
  const notice = NOTICE.exec(task.text);
  if (notice === null) return { heading: null, text: task.text, source: null };
  const text = notice[2].replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
  return { heading: NOTICE_HEADINGS[notice[1]] ?? `Notice from ${notice[1]}`, text, source: notice[1] };
}

/** The message a notice from `source` is sent as (the contracts' `withAppNotice`). */
export function asNotice(source, text) {
  const body = text.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<app-notice source="${source}">\n${body}\n</app-notice>`;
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
function todoOverdue(item, today = new Date()) {
  if (item.due === null || item.state === "done" || item.state === "dropped") return false;
  const [year, month, date] = item.due.split("-").map(Number);
  return new Date(year, month - 1, date).getTime() < startOf(today).getTime();
}

/** The small words under a to-do's title, as the web's row, each with its ink: Doing, Dropped, its due day, Notes, who added it. */
export function todoParts(item, today = new Date()) {
  const parts = [];
  if (item.state === "doing") parts.push({ words: "Doing", ink: "accent" });
  if (item.state === "dropped") parts.push({ words: "Dropped", ink: "" });
  if (item.due !== null)
    parts.push({ words: `Due ${dayWords(item.due, today)}`, ink: todoOverdue(item, today) ? "bad" : "" });
  if (item.notes !== "") parts.push({ words: "Notes", ink: "" });
  if (item.createdBy && item.createdBy.kind === "chat")
    parts.push({ words: `Added by ${item.createdBy.title || "a chat"}`, ink: "" });
  return parts;
}

/** A due day as the editor takes it: none, or YYYY-MM-DD. */
export const dueOk = (due) => due.trim() === "" || /^\d{4}-\d{2}-\d{2}$/.test(due.trim());

/**
 * What was changed in an item's editor, against the item it opened with: all its fields were sent, and put back what a
 * chat had changed meanwhile (an item ticked off was open again).
 */
export function changedFields(opened, typed) {
  const fields = {};
  for (const field of ["title", "notes", "list", "due", "state"])
    if (typed[field] !== opened[field]) fields[field] = typed[field];
  return fields;
}

/**
 * The items with the one being edited always among them, in the list it was opened in: one that a chat moved or removed
 * meanwhile took its editor along, and what was typed.
 */
export function withEdited(items, opened) {
  if (opened === null) return items;
  return items.some((item) => item.id === opened.id)
    ? items.map((item) =>
        item.id === opened.id ? Object.assign({}, item, { list: opened.list }) : item,
      )
    : items.concat([opened]);
}

/** The list as it is with the changes on their way to the server (`session.todoEdits`), made as the server makes them. */
export function withTodoEdits(items, edits) {
  let shown = items;
  for (const { on, makes } of edits) {
    const item = shown.find((one) => one.id === on);
    if (item === undefined) continue;
    if (makes.fields !== undefined) {
      const { state } = makes.fields;
      // The day it was done counts from the press, as the server counts it from its answer.
      const doneAt = state === undefined ? item.doneAt : state === "done" ? Date.now() : null;
      const next = Object.assign({}, item, makes.fields, { doneAt });
      shown = shown.map((one) => (one === item ? next : one));
      continue;
    }
    const rest = shown.filter((one) => one !== item);
    const at =
      makes.gone || makes.before === null ? -1 : rest.findIndex((one) => one.id === makes.before);
    shown = makes.gone
      ? rest
      : at === -1
        ? rest.concat([item])
        : rest.slice(0, at).concat([item], rest.slice(at));
  }
  return shown;
}

/** The items shown, list by list in the board's order, as the web's list has them; a list with none to show is left out. */
export function todosByList(items, lists) {
  return Array.from(new Set(lists.concat(items.map((item) => item.list))))
    .map((name) => ({ name, items: items.filter((item) => item.list === name) }))
    .filter((list) => list.items.length > 0);
}

/** Where `item` goes one step up or down among the items its list shows: before that one's id, or null for last. */
export function todoBefore(inList, item, step) {
  const at = inList.findIndex((one) => one.id === item.id);
  if (inList[at + step] === undefined) return undefined;
  return step === -1 ? inList[at - 1].id : (inList[at + 2] || { id: null }).id;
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
/** "03:24 AM", as an en-US `Intl.DateTimeFormat({hour: "2-digit", minute: "2-digit"})` writes it. */
const clock12 = (day) => {
  const hours = day.getHours();
  return `${two(hours % 12 || 12)}:${two(day.getMinutes())} ${hours < 12 ? "AM" : "PM"}`;
};
/** A task's time as the web's `taskClock` (`Intl.DateTimeFormat({weekday: "short", hour, minute})`) writes it in an
 * en-US browser: "Sat 03:24 AM". */
const taskClock = {
  format(at) {
    const day = new Date(at);
    return `${WEEKDAYS[day.getDay()]} ${clock12(day)}`;
  },
};

/** A time as the time picker holds it, local: "2026-12-12T09:30" (the web's `localInput`, `taskTime.ts`). */
export function localInput(ms) {
  const at = new Date(ms);
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** The picker's value as epoch ms, or null when it holds no time (the web's `fromLocalInput`). */
export function fromLocalInput(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (match === null) return null;
  const [, year, month, date, hour, minute] = match.map(Number);
  const at = new Date(year, month - 1, date, hour, minute);
  return at.getMonth() === month - 1 && at.getDate() === date ? at.getTime() : null;
}

const QUARTER_MS = 15 * 60_000;
/** An hour from `now`, to the next quarter: where the picker starts, and its first quick time. */
export const inAnHour = (now) => Math.ceil((now + 60 * 60_000) / QUARTER_MS) * QUARTER_MS;

/** The quick times above the picker, as the web's `quickTimes`: in an hour, tonight at 11 p.m., tomorrow at 9. */
export function quickTimes(now) {
  const at = (days, hour) => {
    const day = new Date(now);
    day.setDate(day.getDate() + days);
    day.setHours(hour, 0, 0, 0);
    return day.getTime();
  };
  const tonight = at(0, 23);
  return [
    { label: "In an hour", at: inAnHour(now) },
    tonight > now
      ? { label: "Tonight, 11 p.m.", at: tonight }
      : { label: "Tomorrow night, 11 p.m.", at: at(1, 23) },
    { label: "Tomorrow, 9 a.m.", at: at(1, 9) },
  ];
}

/** When a picked time goes, as the web's `timeWords`: "Sat, Dec 12, 3:30 AM". */
export function timeWords(ms) {
  const at = new Date(ms);
  const hours = at.getHours();
  return `${WEEKDAYS[at.getDay()]}, ${MONTHS[at.getMonth()]} ${at.getDate()}, ${hours % 12 || 12}:${two(at.getMinutes())} ${hours < 12 ? "AM" : "PM"}`;
}

/** The picker's value with its day moved by `days`, its hour or its minute set; an unreadable value starts from `now`
 * an hour on. */
export function pickerSet(value, change, now = Date.now()) {
  const at = new Date(fromLocalInput(value) ?? inAnHour(now));
  if (change.days !== undefined) at.setDate(at.getDate() + change.days);
  if (change.hour !== undefined) at.setHours(change.hour);
  if (change.minute !== undefined) at.setMinutes(change.minute);
  return localInput(at.getTime());
}

/** The day of a picker's value ("2026-12-12"), whether it is today, so the day cannot go earlier, and its time. */
export function pickerDay(value, now = Date.now()) {
  const at = new Date(fromLocalInput(value) ?? inAnHour(now));
  return {
    date: localInput(at.getTime()).slice(0, 10),
    today: startOf(at).getTime() <= startOf(new Date(now)).getTime(),
    hour: at.getHours(),
    minute: at.getMinutes(),
  };
}

/** The picker's value on the day `date` ("2026-12-24"), at the time it had; null for what is no whole date. */
export function pickerDate(value, date, now = Date.now()) {
  const picked = `${date.trim()}T${localInput(fromLocalInput(value) ?? inAnHour(now)).slice(11)}`;
  return fromLocalInput(picked) === null ? null : picked;
}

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
  return (
    show === "all" || (show === "done" ? state === "done" : state === "open" || state === "doing")
  );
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

/** What the dashboard says of the held chats on a server older than they are. */
export const HELD_LATER = "The held chats come with the next server update.";

/** A call that failed: `later` when the server is older than the part, else "Could not …: " and the server's words. */
export function problemWords(words, later, deed) {
  return /Unknown (method|port)/.test(words) ? later : `Could not ${deed}: ${words}`;
}

export function usageActivityWords(entry) {
  const words = {
    paused: "Paused",
    continued: "Continued",
    // Only in activity from when chats continued one at a time.
    held_again: "Held again before its turn",
    resumed_by_hand: "Resumed by hand",
    continued_now: "Continued now, by you",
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
  const by =
    hold.rule === "@budget" ? "Its own budget" : rule === undefined ? "Its own limit" : rule.name;
  switch (hold.reason || "five_hour") {
    case "five_hour":
      return `${by}: the 5-hour window is at its limit${until}`;
    case "weekly":
      return `${by}: the weekly window is at its limit${until}`;
    case "pace":
      return `${by}: the 5-hour window would pass its line before the reset${until}`;
    case "hours":
      return `${by}: inside its hours${until}`;
    default:
      return `${by}: the 5-hour window is at its limit${until}`;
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

/** The windows a chart over the day can draw: those read at least twice, in the server's order. */
export function chartWindows(history) {
  return history === null ? [] : history.windows.filter((window) => window.readings.length >= 2);
}

/** When the first and the last of some windows' readings were, as `[first, last]`. */
export function chartSpan(windows) {
  let first = Number.MAX_VALUE;
  let last = 0;
  for (const window of windows)
    for (const reading of window.readings) {
      first = Math.min(first, reading[0]);
      last = Math.max(last, reading[0]);
    }
  return windows.length === 0 ? [0, 0] : [first, last];
}

/** What a window stood at when time `at` was the nearest one read, in percent; null outside its readings. */
export function usedAt(window, at) {
  const readings = window.readings;
  if (at < readings[0][0] || at > readings[readings.length - 1][0]) return null;
  let nearest = readings[0];
  for (const reading of readings)
    if (Math.abs(reading[0] - at) < Math.abs(nearest[0] - at)) nearest = reading;
  return nearest[1];
}
