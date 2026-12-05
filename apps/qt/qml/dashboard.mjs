// Dashboard words and pure list calculations, kept in step with apps/ui/src/dashboard/{waiting,words}.ts.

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

export function requestWords(count) {
  return count === 1 ? "1 request" : `${new Intl.NumberFormat("en-US").format(count)} requests`;
}

export function dollars(cost) {
  if (cost > 0 && cost < 0.005) return "under $0.01";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(cost);
}

export function compact(value) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

export function percent(value) {
  return new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 }).format(
    value,
  );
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

export function todoWords(item) {
  return item.title;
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

const taskClock = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
});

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
  if (!Number.isFinite(cost) || cost <= 0) return "$0.00";
  if (cost < 0.005) return "under $0.01";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cost);
}
